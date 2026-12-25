import { Clock, Data, DateTime, Effect, Fiber, Option, type Redacted } from "effect"
import type { SqlError } from "effect/sql/SqlError"
import type { StreamType } from "~/domain/content"
import type { Channel } from "./channels"
import * as Cinemeta from "./cinemeta"
import * as Movies from "./movies"
import * as Preparation from "./preparation"
import { type App, later } from "./services"
import * as Streams from "./streams"
import type { Outcome, Reason, Stream } from "./streams"
import * as TorBox from "./torbox"
import * as TorBoxAccount from "./torbox-account"
import * as Tv from "./tv"

/**
 * What happens when Stremio asks for a programme. It gets the address of the file on TorBox, or for
 * TV the holding clip, and the Channel moves on to what was asked for.
 */

/**
 * How long to look for a stream while the viewer waits. A TV programme has the holding clip to fall
 * back on. A movie has nothing, so it may take longer.
 */
const LOOK_FOR_MS = { series: 6_000, movie: 20_000 } as const

/** For a request to TorBox that was under way when the time was up. */
const GRACE_MS = 3_000

const SOURCES_TRIED = 3

export type Answer =
  | { readonly kind: "stream"; readonly address: string }
  /** A clip saying the programme will be back, after which Stremio plays the next one. */
  | { readonly kind: "holding" }
  /** Stremio asks with HEAD whether the address works before anyone presses play. */
  | { readonly kind: "probe" }
  | { readonly kind: "refused"; readonly status: 404 | 502 | 503; readonly message: string }

export interface Viewer {
  readonly address: string | null
  readonly isProbe: boolean
}

class Gone extends Data.TaggedError("Gone")<{}> {}

/** Why there is no address. `no-address`: there is a stream, but TorBox does not say where it is. */
type Missing = Reason | "downloading" | "no-address"

/** With these no other episode would play either, so a TV Channel stays where it is. */
const TORBOX_TROUBLE: ReadonlySet<Missing> = new Set(["account-refused", "account-full", "no-address"])

type Played =
  | { readonly found: true; readonly address: string; readonly quality: string }
  | { readonly found: false; readonly reason: Missing }

const notFound = (reason: Missing): Played => ({ found: false, reason })

/** The address of the stream's file, if TorBox still has it. */
const addressOf = (token: Redacted.Redacted, stream: Stream, viewer: Viewer, deadline: number) =>
  Effect.gen(function* () {
    const limitMs = Math.max(1, deadline - (yield* Clock.currentTimeMillis))
    const torrent = yield* TorBox.torrent(token, stream.torrentId, limitMs)

    if (!torrent.isReady || !torrent.files.some((file) => file.id === stream.fileId)) return yield* new Gone()

    return yield* TorBox.link(token, stream, { viewerAddress: viewer.address, limitMs })
  }).pipe(
    Effect.catchTag("TorBoxError", (error) => Effect.fail(error.isGone ? new Gone() : error)),
    Effect.retry({
      times: 2,
      while: (error) => Effect.map(Clock.currentTimeMillis, (now) => error instanceof TorBox.TorBoxError && error.isPassing && now < deadline),
    }),
  )

/** Finds a stream and its address, going on to another source when TorBox no longer has the first. */
const lookFor = (key: Streams.Key, token: Redacted.Redacted, viewer: Viewer, deadline: number) =>
  Effect.gen(function* () {
    const without = new Set<string>()

    while (without.size < SOURCES_TRIED) {
      const outcome: Outcome = yield* Streams.select(key, { token, without, deadline })

      if (outcome.status === "downloading") return notFound("downloading")

      if (outcome.status === "unavailable") return notFound(outcome.reason)

      // Nobody is waiting any more. The stream is kept for next time, and an address would expire before then.
      if ((yield* Clock.currentTimeMillis) >= deadline + GRACE_MS) return notFound("out-of-time")

      const { stream } = outcome
      const address = yield* addressOf(token, stream, viewer, deadline).pipe(Effect.catchTag("Gone", () => Effect.succeed(null)))

      if (address !== null) return { found: true, address, quality: stream.quality } satisfies Played

      yield* Streams.discard(token, stream)
      without.add(stream.infoHash)
    }

    return notFound("source-rejected")
  }).pipe(
    Effect.catchTag("TorBoxError", (error) =>
      Effect.as(
        Effect.logWarning("TorBox gave no address", error),
        notFound(error.isAboutAccount ? (error.status === 429 ? "account-full" : "account-refused") : "no-address"),
      ),
    ),
  )

/** Answers in time. A search that is not done goes on after the response, for the next request to find. */
const lookBriefly = (key: Streams.Key, token: Redacted.Redacted, viewer: Viewer) =>
  Effect.gen(function* () {
    const lookMs = LOOK_FOR_MS[key.type]
    const deadline = (yield* Clock.currentTimeMillis) + lookMs
    const search = yield* Effect.forkDetach(lookFor(key, token, viewer, deadline))
    const played = yield* Effect.timeoutOption(Fiber.join(search), lookMs + GRACE_MS)

    if (Option.isSome(played)) return played.value

    yield* later("Finishing a search for a stream", Fiber.join(search))

    return notFound("out-of-time")
  })

const logged = (channel: Channel, videoId: string, event: string, details: { readonly quality?: string; readonly cdnHost?: string; readonly reason?: string } = {}) =>
  Effect.logInfo("Channel playback", { event, householdId: channel.householdId, channelId: channel.id, videoId, ...details })

// ---------------------------------------------------------------- TV

const playEpisode = (channel: Channel, videoId: string, viewer: Viewer) =>
  Effect.gen(function* () {
    const schedule = yield* Tv.schedule(channel)
    const index = schedule.findIndex((programme) => programme.videoId === videoId)

    if (index === -1 && !(yield* Tv.isFromEarlierSchedule(channel, videoId))) {
      yield* logged(channel, videoId, "programme_rejected")

      return { kind: "refused", status: 404, message: "Programme not found in this Channel." } satisfies Answer
    }

    if (viewer.isProbe) return { kind: "probe" } satisfies Answer

    // An episode that was put off comes round again by itself. A player going through an older list may
    // still ask for it, and moving the Channel there would skip what comes before it.
    if (index === -1 || (index > 0 && (yield* Tv.isUnavailable(channel, videoId)))) {
      yield* logged(channel, videoId, "deferred_snapshot")

      return { kind: "holding" } satisfies Answer
    }

    const token = yield* TorBoxAccount.token(channel.householdId)

    if (Option.isNone(token)) {
      yield* Tv.advanceTo(channel, videoId)

      return { kind: "holding" } satisfies Answer
    }

    const played = yield* lookBriefly({ householdId: channel.householdId, type: "series", videoId }, token.value, viewer)

    if (played.found) {
      yield* Tv.advanceTo(channel, videoId)
      yield* Tv.markAvailable(channel, videoId)
      yield* logged(channel, videoId, "cdn_handoff", { quality: played.quality, cdnHost: new URL(played.address).hostname })
    } else {
      yield* logged(channel, videoId, "selection_unavailable", { reason: played.reason })

      if (!TORBOX_TROUBLE.has(played.reason)) {
        yield* Tv.advanceTo(channel, videoId)
        yield* Tv.defer(channel, videoId)
      }
    }

    yield* later("Preparing the next programmes", Preparation.ensure(channel.householdId))

    return played.found ? ({ kind: "stream", address: played.address } satisfies Answer) : ({ kind: "holding" } satisfies Answer)
  })

// ---------------------------------------------------------------- movies

/** Asks Cinemeta for the runtime after the response, so a slow answer does not hold up the movie. */
const noteStart = (channel: Channel, movie: Movies.RotationMovie) =>
  Effect.gen(function* () {
    const startedAt = yield* DateTime.now

    yield* later(
      "Noting that a movie started",
      Effect.gen(function* () {
        const title = yield* Effect.option(Cinemeta.detail("movie", movie.imdbId))

        yield* Movies.start(channel, movie, { startedAt, runtimeMinutes: Option.getOrNull(title)?.runtimeMinutes ?? null })
      }),
    )
  })

const refusal = (reason: Missing): Answer => {
  if (reason === "account-refused") return { kind: "refused", status: 503, message: "TorBox refused this Household's token." }

  if (reason === "account-full") return { kind: "refused", status: 503, message: "This Household's TorBox account is at its limit." }

  return reason === "downloading" || reason === "out-of-time" || reason === "no-answer" || reason === "no-address"
    ? { kind: "refused", status: 503, message: "The movie is still being prepared. Try again shortly." }
    : { kind: "refused", status: 404, message: "No stream was found for this movie." }
}

const playMovie = (channel: Channel, imdbId: string, viewer: Viewer) =>
  Effect.gen(function* () {
    const current = yield* Movies.current(channel)
    const isCurrent = current?.imdbId === imdbId

    if (!isCurrent && !(yield* Movies.hasJustFinished(channel, imdbId))) {
      yield* logged(channel, imdbId, "programme_rejected")

      return { kind: "refused", status: 404, message: "Programme not found in this Channel." } satisfies Answer
    }

    if (viewer.isProbe) return { kind: "probe" } satisfies Answer

    const token = yield* TorBoxAccount.token(channel.householdId)

    if (Option.isNone(token)) {
      return { kind: "refused", status: 503, message: "TorBox is not connected for this Household." } satisfies Answer
    }

    const played = yield* lookBriefly({ householdId: channel.householdId, type: "movie", videoId: imdbId }, token.value, viewer)

    if (!played.found) {
      yield* logged(channel, imdbId, "selection_unavailable", { reason: played.reason })

      return refusal(played.reason)
    }

    if (current && isCurrent) yield* noteStart(channel, current)

    yield* logged(channel, imdbId, "cdn_handoff", { quality: played.quality, cdnHost: new URL(played.address).hostname })

    return { kind: "stream", address: played.address } satisfies Answer
  })

export const play = (channel: Channel, videoId: string, viewer: Viewer) => {
  const playing: Effect.Effect<Answer, SqlError, App> =
    channel.type === "tv" ? playEpisode(channel, videoId, viewer) : playMovie(channel, videoId, viewer)

  const failed: Answer =
    channel.type === "tv" ? { kind: "holding" } : { kind: "refused", status: 502, message: "The movie cannot be played right now." }

  return playing.pipe(Effect.catchCause((cause) => Effect.as(Effect.logError("Channel playback failed", cause), failed)))
}

/**
 * Plays a stream that is already prepared, without a Channel. Add-on installs from before the
 * Channels played by themselves ask this way, and guess ahead, so nothing is searched for or moved.
 */
export const playPrepared = (householdId: string, type: StreamType, videoId: string, viewer: Viewer) =>
  Effect.gen(function* () {
    const stream = yield* Streams.prepared({ householdId, type, videoId })
    const token = yield* TorBoxAccount.token(householdId)

    if (!stream || Option.isNone(token)) return { kind: "refused", status: 404, message: "This stream is no longer ready." } satisfies Answer

    if (viewer.isProbe) return { kind: "probe" } satisfies Answer

    const deadline = (yield* Clock.currentTimeMillis) + LOOK_FOR_MS[type]
    const address = yield* addressOf(token.value, stream, viewer, deadline)

    return { kind: "stream", address } satisfies Answer
  }).pipe(
    Effect.catchTags({
      Gone: () => Effect.succeed<Answer>({ kind: "refused", status: 404, message: "This stream is no longer ready." }),
      TorBoxError: () => Effect.succeed<Answer>({ kind: "refused", status: 503, message: "TorBox is not answering. Try again shortly." }),
    }),
  )
