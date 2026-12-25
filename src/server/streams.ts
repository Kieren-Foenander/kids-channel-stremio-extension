import { Clock, Data, Effect, type Redacted } from "effect"
import { effect } from "reylo/effect"
import type { StreamType } from "~/domain/content"
import { type Candidate, fileFor, releaseYear, type TorrentFile, type Wanted } from "~/domain/releases"
import { atomically } from "./atomically"
import { discover } from "./discovery"
import addStream from "./sql/streams/add.sql"
import ban from "./sql/streams/ban.sql"
import listBanned from "./sql/streams/banned.sql"
import findStream from "./sql/streams/find.sql"
import removeStream from "./sql/streams/remove.sql"
import updateStream from "./sql/streams/update.sql"
import countUses from "./sql/streams/uses.sql"
import wantedEpisode from "./sql/streams/wanted_episode.sql"
import wantedMovie from "./sql/streams/wanted_movie.sql"
import * as TorBox from "./torbox"
import type { Torrent, TorBoxError } from "./torbox"

/**
 * Chooses the torrent a programme is played from and keeps the choice for a day. A torrent TorBox
 * already has plays at once, so those are tried first. For an episode, one that must be downloaded is
 * started if there is none; a Preparation Run then finds it ready later.
 */

const MINUTE = 60_000

const KEPT_MS = 24 * 60 * MINUTE

const BANNED_MS = 24 * 60 * MINUTE

/** A torrent with few peers can take this long to say which files it has. */
const FILES_LIMIT_MS = 15 * MINUTE

const STALLED_MS = 5 * MINUTE

const POLL_MS = 250

/** Each one tried adds a torrent to the account, so not every candidate is. */
const CANDIDATES_TRIED = 10

/** TorBox takes at most this many in one question. */
const CACHE_LOOKUP = 100

/** Stored while the torrent has not said which files it has. */
const NO_FILE_YET = -1

export interface Key {
  readonly householdId: string
  readonly type: StreamType
  readonly videoId: string
}

export type Stream = NonNullable<Effect.Success<ReturnType<typeof find>>>

/** Why there is nothing to play. */
export type Reason =
  | "no-sources"
  | "sources-exhausted"
  | "wrong-files"
  | "slow-files"
  | "source-rejected"
  | "no-answer"
  | "out-of-time"
  | "account-refused"
  | "account-full"

export type Outcome =
  | { readonly status: "ready"; readonly stream: Stream }
  /** TorBox is fetching it. The stream is there once its file is known. */
  | { readonly status: "downloading"; readonly stream: Stream }
  | { readonly status: "unavailable"; readonly reason: Reason }

export interface Search {
  readonly token: Redacted.Redacted
  /** Torrents that were tried a moment ago and did not play. */
  readonly without?: ReadonlySet<string>
  /** When to stop, in epoch milliseconds. Someone is waiting for the answer. */
  readonly deadline?: number
  /** How long to wait for a torrent TorBox should already have. */
  readonly readyWithinMs?: number
}

const iso = (at: number) => new Date(at).toISOString()

const isPast = (deadline: number | undefined) =>
  Effect.map(Clock.currentTimeMillis, (now) => deadline !== undefined && now >= deadline)

const limitFor = (deadline: number | undefined, most: number) =>
  Effect.map(Clock.currentTimeMillis, (now) => (deadline === undefined ? most : Math.max(1, Math.min(most, deadline - now))))

const unavailable = (reason: Reason): Outcome => ({ status: "unavailable", reason })

const outcomeOf = (stream: Stream): Outcome => ({ status: stream.isPending ? "downloading" : "ready", stream })

const accountOutcome = (error: TorBoxError): Outcome =>
  unavailable(error.status === 401 || error.status === 403 ? "account-refused" : "account-full")

const keyParams = (key: Key) => ({ household_id: key.householdId, type: key.type, video_id: key.videoId })

export const find = (key: Key) => effect(findStream, keyParams(key))

/** The programme a stream is for, as this Household approved it. */
export const wantedFor = ({ householdId, type, videoId }: Key) =>
  Effect.gen(function* () {
    if (type === "movie") {
      const movie = yield* effect(wantedMovie, { household_id: householdId, imdb_id: videoId })

      if (!movie) return null

      const { programmeId, title, releaseInfo } = movie

      return { programmeId, type: "movie", imdbId: videoId, title, year: releaseYear(releaseInfo), episode: null } satisfies Wanted
    }

    const show = yield* effect(wantedEpisode, { household_id: householdId, video_id: videoId })

    if (!show) return null

    const { programmeId, imdbId, title, releaseInfo, season, episode } = show

    return { programmeId, type: "show", imdbId, title, year: releaseYear(releaseInfo), episode: { season, episode } } satisfies Wanted
  })

// ---------------------------------------------------------------- torrents we added

/** Deletes a torrent from the account unless a stream still uses it. It may be the Parent's own, so only one we added. */
export const cleanUp = (token: Redacted.Redacted, householdId: string, torrentId: string) =>
  Effect.gen(function* () {
    const { uses } = yield* effect(countUses, { household_id: householdId, torrent_id: torrentId })

    if (uses === 0) yield* TorBox.remove(token, torrentId)
  }).pipe(Effect.catchTag("TorBoxError", (error) => Effect.logWarning("A torrent was not deleted from TorBox", error)))

/** Forgets a choice, and deletes its torrent if we added it. */
export const discard = (
  token: Redacted.Redacted,
  stream: Pick<Stream, "householdId" | "type" | "videoId" | "torrentId" | "staleAt" | "wasAdded">,
) =>
  Effect.gen(function* () {
    yield* effect(removeStream, { ...keyParams(stream), torrent_id: stream.torrentId, stale_at: stream.staleAt })

    if (stream.wasAdded) yield* cleanUp(token, stream.householdId, stream.torrentId)
  })

/** Deletes an old stream's torrent, and then the stream. Both stay when TorBox does not delete it. */
export const retire = (
  token: Redacted.Redacted,
  stream: Pick<Stream, "householdId" | "type" | "videoId" | "torrentId" | "staleAt">,
) =>
  Effect.gen(function* () {
    const { uses, staleAt } = yield* effect(countUses, { household_id: stream.householdId, torrent_id: stream.torrentId })

    // Someone has played it since it was listed, and it was kept for another day.
    if (uses === 1 && staleAt !== stream.staleAt) return

    if (uses === 1) yield* TorBox.remove(token, stream.torrentId)

    yield* effect(removeStream, { ...keyParams(stream), torrent_id: stream.torrentId, stale_at: stream.staleAt })
  }).pipe(Effect.catchTag("TorBoxError", (error) => Effect.logWarning("An old torrent was not deleted from TorBox", error)))

const banSource = (key: Key, source: { readonly programmeId: string; readonly infoHash: string }, reason: string) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis

    yield* effect(ban, {
      ...keyParams(key),
      programme_id: source.programmeId,
      info_hash: source.infoHash,
      reason,
      now: iso(now),
      retry_at: iso(now + (reason === "slow-files" ? FILES_LIMIT_MS : BANNED_MS)),
    })
  })

// ---------------------------------------------------------------- the stored choice

const update = (stream: Stream, changes: Partial<Stream>) =>
  Effect.gen(function* () {
    const next = { ...stream, ...changes }

    yield* effect(updateStream, {
      ...keyParams(next),
      torrent_id: next.torrentId,
      file_id: next.fileId,
      filename: next.filename,
      is_pending: next.isPending ? 1 : 0,
      progress: next.progress,
      progress_at: next.progressAt,
      stale_at: next.staleAt,
    })

    return next
  })

const baseName = (path: string) => path.split("/").at(-1) ?? path

/** Looks at a download that had not finished: whether it has now, still might, or never will. */
const followUp = (stream: Stream, torrent: Torrent, now: number) =>
  Effect.gen(function* () {
    let current = stream

    if (torrent.hasFailed) return { rejected: torrent.state }

    if (stream.fileId === NO_FILE_YET) {
      if (torrent.files.length === 0) {
        return now - Date.parse(stream.selectedAt) < FILES_LIMIT_MS ? { downloading: stream } : { rejected: "slow-files" }
      }

      const wanted = yield* wantedFor(stream)
      const file = wanted && fileFor(torrent.files, wanted)

      if (!file) return { rejected: "wrong-files" }

      current = yield* update(stream, { fileId: file.id, filename: baseName(file.path), progressAt: iso(now) })
    }

    if (torrent.isReady) return { ready: yield* update(current, { isPending: false }) }

    if (torrent.progress > current.progress || torrent.speed > 0) {
      const progress = Math.max(torrent.progress, current.progress)

      return { downloading: yield* update(current, { progress, progressAt: iso(now) }) }
    }

    return now - Date.parse(current.progressAt ?? current.selectedAt) < STALLED_MS ? { downloading: current } : { rejected: "stalled" }
  })

/** What the stored choice is worth now. Null when another has to be made. */
const checkStored = (key: Key, { token, without, deadline }: Search) =>
  Effect.gen(function* () {
    const stream = yield* find(key)

    if (!stream) return null

    if (without?.has(stream.infoHash)) {
      yield* discard(token, stream)

      return null
    }

    const now = yield* Clock.currentTimeMillis
    const isExpired = Date.parse(stream.staleAt) <= now

    if (!stream.isPending && !isExpired) return { status: "ready", stream } satisfies Outcome

    const torrent = yield* TorBox.torrent(token, stream.torrentId, yield* limitFor(deadline, 10_000)).pipe(
      Effect.catchTag("TorBoxError", (error) => Effect.succeed(error)),
    )

    if (torrent instanceof TorBox.TorBoxError) {
      if (torrent.isGone) {
        yield* discard(token, stream)

        return null
      }

      if (torrent.isAboutAccount) return accountOutcome(torrent)

      return stream.isPending ? ({ status: "downloading", stream } satisfies Outcome) : unavailable("no-answer")
    }

    if (!stream.isPending) {
      // Another day for a file that still plays, rather than a search that may find nothing.
      if (torrent.isReady && torrent.files.some((file) => file.id === stream.fileId)) {
        return { status: "ready", stream: yield* update(stream, { staleAt: iso(now + KEPT_MS) }) } satisfies Outcome
      }

      yield* discard(token, stream)

      return null
    }

    const followed = isExpired && !torrent.isReady ? { rejected: "expired" } : yield* followUp(stream, torrent, now)

    if (followed.ready) return { status: "ready", stream: followed.ready } satisfies Outcome

    if (followed.downloading) return { status: "downloading", stream: followed.downloading } satisfies Outcome

    yield* banSource(key, stream, followed.rejected ?? "expired")
    yield* discard(token, stream)

    return null
  })

// ---------------------------------------------------------------- trying a candidate

class Rejected extends Data.TaggedError("Rejected")<{ readonly reason: "wrong-files" | "slow-files" | "source-rejected" }> {}

class NotCached extends Data.TaggedError("NotCached")<{}> {}

class NoAnswer extends Data.TaggedError("NoAnswer")<{}> {}

/** Asks for the torrent until it is as wanted, or the time is up: then it answers the last it saw. */
const waitFor = (
  token: Redacted.Redacted,
  id: string,
  isDone: (torrent: Torrent) => boolean,
  { withinMs, deadline }: { readonly withinMs: number; readonly deadline: number | undefined },
) =>
  Effect.gen(function* () {
    const until = Math.min((yield* Clock.currentTimeMillis) + withinMs, deadline ?? Infinity)
    let last: Torrent | null = null

    while ((yield* Clock.currentTimeMillis) < until) {
      last = yield* TorBox.torrent(token, id, yield* limitFor(until, 10_000))

      if (isDone(last) || last.hasFailed) return last

      yield* Effect.sleep(POLL_MS)
    }

    return last
  })

const isCacheMiss = (error: TorBoxError) => /cache/i.test(error.code ?? "") || /not cached/i.test(error.detail)

interface Chosen {
  readonly torrentId: string
  readonly file: TorrentFile | null
  readonly isReady: boolean
  readonly progress: number
  readonly wasAdded: boolean
}

const tryCandidate = (
  key: Key,
  { candidate, wanted, onlyIfCached }: { readonly candidate: Candidate; readonly wanted: Wanted; readonly onlyIfCached: boolean },
  { token, deadline, readyWithinMs = 5_000 }: Search,
) =>
  Effect.gen(function* () {
    // A little earlier than now: TorBox's clock need not agree with this one.
    const since = (yield* Clock.currentTimeMillis) - MINUTE
    const torrentId = yield* TorBox.add(token, candidate.magnet, { onlyIfCached })
    let seen: Torrent | null = null

    /** Looks once more, past the deadline too, when there was no time to see whose it is. Unsure counts as the Parent's. */
    const wasAdded = Effect.gen(function* () {
      const { addedAt } = seen ?? (yield* TorBox.torrent(token, torrentId))

      return addedAt !== null && addedAt >= since
    }).pipe(Effect.catchTag("TorBoxError", () => Effect.succeed(false)))

    const choose = Effect.gen(function* () {
      seen = yield* waitFor(token, torrentId, (torrent) => torrent.files.length > 0, { withinMs: 10_000, deadline })

      if (seen?.hasFailed) return yield* new Rejected({ reason: "source-rejected" })

      if (!seen || seen.files.length === 0) {
        // An episode's download may take its time to list its files. A Preparation Run looks again.
        if (!onlyIfCached && wanted.episode) {
          return { torrentId, file: null, isReady: false, progress: seen?.progress ?? 0, wasAdded: yield* wasAdded } satisfies Chosen
        }

        // A wait cut short by the deadline says nothing against the source.
        return yield* (yield* isPast(deadline)) ? new NoAnswer() : new Rejected({ reason: "slow-files" })
      }

      const file = fileFor(seen.files, wanted)

      if (!file) return yield* new Rejected({ reason: "wrong-files" })

      const ready = seen.isReady
        ? seen
        : ((yield* waitFor(token, torrentId, (torrent) => torrent.isReady, { withinMs: readyWithinMs, deadline })) ?? seen)

      if (ready.hasFailed) return yield* new Rejected({ reason: "source-rejected" })

      return { torrentId, file, isReady: ready.isReady, progress: ready.progress, wasAdded: yield* wasAdded } satisfies Chosen
    })

    return yield* choose.pipe(
      Effect.tapError(() => Effect.flatMap(wasAdded, (isOurs) => (isOurs ? cleanUp(token, key.householdId, torrentId) : Effect.void))),
    )
  }).pipe(
    Effect.catchTag("TorBoxError", (error): Effect.Effect<never, TorBoxError | NotCached | NoAnswer | Rejected> => {
      if (error.isAboutAccount) return Effect.fail(error)

      if (onlyIfCached && isCacheMiss(error)) return Effect.fail(new NotCached())

      return Effect.fail(error.isRefusal ? new Rejected({ reason: "source-rejected" }) : new NoAnswer())
    }),
  )

const store = (key: Key, candidate: Candidate, wanted: Wanted, chosen: Chosen, token: Redacted.Redacted) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis

    const [, stored] = yield* atomically([
      addStream.bindParams({
        ...keyParams(key),
        programme_id: wanted.programmeId,
        torrent_id: chosen.torrentId,
        info_hash: candidate.infoHash,
        file_id: chosen.file?.id ?? NO_FILE_YET,
        filename: baseName(chosen.file?.path ?? ""),
        quality: candidate.quality,
        seeders: candidate.seeders,
        now: iso(now),
        stale_at: iso(now + KEPT_MS),
        is_pending: chosen.isReady ? 0 : 1,
        progress: chosen.progress,
        was_added: chosen.wasAdded ? 1 : 0,
      }),
      findStream.bindParams(keyParams(key)),
    ])

    // Another request chose first, and its choice stands.
    if (stored?.torrentId !== chosen.torrentId && chosen.wasAdded) yield* cleanUp(token, key.householdId, chosen.torrentId)

    return stored ? outcomeOf(stored) : unavailable("no-answer")
  })

// ---------------------------------------------------------------- choosing

const choose = (key: Key, wanted: Wanted, search: Search) =>
  Effect.gen(function* () {
    const { token, without, deadline } = search

    if (yield* isPast(deadline)) return unavailable("out-of-time")

    const banned = yield* effect(listBanned, { ...keyParams(key), now: iso(yield* Clock.currentTimeMillis) })
    const { candidates, allAnswered, anyAnswered } = yield* discover(wanted, yield* limitFor(deadline, 10_000))
    const refused = new Set([...(without ?? []), ...banned.map((source) => source.infoHash)])
    const usable = candidates.filter((candidate) => !refused.has(candidate.infoHash))
    const lookup = usable.slice(0, CACHE_LOOKUP).map((candidate) => candidate.infoHash)

    // Which are cached only sets the order, so without an answer they are tried as they come.
    const cached =
      lookup.length === 0
        ? new Set<string>()
        : yield* TorBox.cached(token, lookup, yield* limitFor(deadline, 10_000)).pipe(
            Effect.catchIf((error) => !error.isAboutAccount, () => Effect.succeed(new Set<string>())),
          )

    const ordered = usable.toSorted((left, right) => Number(cached.has(right.infoHash)) - Number(cached.has(left.infoHash)))
    let problem: Reason = "sources-exhausted"

    const attempt = (candidate: Candidate, onlyIfCached: boolean) =>
      tryCandidate(key, { candidate, wanted, onlyIfCached }, search).pipe(
        Effect.flatMap((chosen) => store(key, candidate, wanted, chosen, token)),
        Effect.catchTags({
          NotCached: () => Effect.succeed(null),
          NoAnswer: () => Effect.succeed(unavailable("no-answer")),
          Rejected: ({ reason }) =>
            Effect.gen(function* () {
              refused.add(candidate.infoHash)
              yield* banSource(key, { programmeId: wanted.programmeId, infoHash: candidate.infoHash }, reason)

              return unavailable(reason)
            }),
        }),
      )

    for (const candidate of ordered.slice(0, CANDIDATES_TRIED)) {
      if (yield* isPast(deadline)) break

      const outcome = yield* attempt(candidate, true)

      if (outcome && outcome.status !== "unavailable") return outcome

      problem = outcome?.reason ?? problem
    }

    const download = usable.find((candidate) => !refused.has(candidate.infoHash))

    // A movie is only played from a torrent TorBox has: nobody waits for a download of that size.
    if (wanted.episode && download && !(yield* isPast(deadline))) {
      const outcome = yield* attempt(download, false)

      if (outcome && outcome.status !== "unavailable") return outcome

      problem = outcome?.reason ?? problem
    }

    const foundNothing = candidates.length === 0 && allAnswered

    if (!foundNothing && (yield* isPast(deadline))) return unavailable("out-of-time")

    if (candidates.length === 0) return unavailable(anyAnswered ? "no-sources" : "no-answer")

    return unavailable(problem)
  }).pipe(Effect.catchTag("TorBoxError", (error) => Effect.as(Effect.logWarning("TorBox refused the account", error), accountOutcome(error))))

/** The stream to play the programme from, or why there is none yet. */
export const select = (key: Key, search: Search) =>
  Effect.gen(function* () {
    const stored = yield* checkStored(key, search)

    if (stored) return stored

    const wanted = yield* wantedFor(key)

    return wanted ? yield* choose(key, wanted, search) : unavailable("no-sources")
  })

/** A stream that can play now, without looking for one. */
export const prepared = (key: Key) =>
  Effect.gen(function* () {
    const stream = yield* find(key)
    const now = yield* Clock.currentTimeMillis

    return stream && !stream.isPending && Date.parse(stream.staleAt) > now ? stream : null
  })
