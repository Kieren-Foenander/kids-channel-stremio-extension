import { Effect } from "effect"
import type { SqlError } from "effect/sql/SqlError"
import { channelTypeForStream, type StreamType } from "~/domain/content"
import * as Stremio from "~/domain/stremio"
import * as Channels from "./channels"
import * as Clips from "./clips"
import { NotFound } from "./errors"
import * as Households from "./households"
import type { Household } from "./households"
import * as Movies from "./movies"
import * as Playback from "./playback"
import type { Answer, Viewer } from "./playback"
import type { App } from "./services"
import * as Streams from "./streams"
import * as TorBoxAccount from "./torbox-account"
import * as Tv from "./tv"

/** What Stremio asks for, under /addons/<the Household's secret>. */

export const ADDON_PREFIX = "/addons/"

/** Stremio on the web is on another site, and it fetches from a browser. */
const OPEN = { "access-control-allow-origin": "*" }

const FRESH = { ...OPEN, "cache-control": "no-store" }

const json = <A extends {}>(value: A, status = 200, headers: Readonly<Record<string, string>> = FRESH) => Response.json(value, { status, headers })

const refuse = (status: number, error: string) => json({ error }, status)

const isStreamType = (value: string | undefined): value is StreamType => value === "series" || value === "movie"

const decoded = (segment: string): string => {
  try {
    return decodeURIComponent(segment)
  } catch {
    // Not something this app has written, so it matches nothing.
    return ""
  }
}

const withoutEnding = (segment: string | undefined, ending: string): string | null =>
  segment?.endsWith(ending) ? segment.slice(0, -ending.length) : null

const viewerOf = (request: Request): Viewer => ({
  address: request.headers.get("cf-connecting-ip"),
  isProbe: request.method === "HEAD",
})

const respond = (answer: Answer, request: Request) => {
  if (answer.kind === "stream") {
    return Effect.succeed(new Response(null, { status: 302, headers: { ...FRESH, location: answer.address, "referrer-policy": "no-referrer" } }))
  }

  if (answer.kind === "holding") return Clips.serve("programme-unavailable", request, { isKept: false })

  if (answer.kind === "probe") {
    return Effect.succeed(new Response(null, { headers: { ...FRESH, "accept-ranges": "bytes", "content-type": "application/octet-stream" } }))
  }

  return Effect.succeed(refuse(answer.status, answer.message))
}

// ---------------------------------------------------------------- the resources

const catalog = (household: Household, type: string, id: string, origin: string) =>
  Effect.map(Channels.list(household.id), (channels) => json(Stremio.catalog(type, id, origin, channels)))

const meta = (household: Household, type: StreamType, id: string, origin: string) =>
  Effect.gen(function* () {
    const channels = yield* Channels.list(household.id)
    const channel = channels.find((each) => each.type === channelTypeForStream(type) && Stremio.stremioId(each) === id)
    const address = { origin, secret: household.secret }

    if (!channel) return json({ meta: null })

    if (channel.type === "tv") return json(Stremio.tvMeta(channel, yield* Tv.schedule(channel), address))

    yield* Movies.finishIfWatched(channel)

    return json(Stremio.movieMeta(channel, yield* Movies.current(channel), address))
  })

const play = (household: Household, type: StreamType, channelId: string, videoId: string, request: Request) =>
  Effect.gen(function* () {
    const channel = yield* Channels.find(household.id, channelId, channelTypeForStream(type))

    return yield* respond(yield* Playback.play(channel, videoId, viewerOf(request)), request)
  })

/** The sign-off comes after a movie, so asking for it is how the Channel learns the movie is over. */
const signOff = (household: Household, channelId: string, turn: { readonly cycle: number; readonly position: number }, request: Request) =>
  Effect.gen(function* () {
    const channel = yield* Channels.find(household.id, channelId, "movie")

    if (request.method === "GET") yield* Movies.finish(channel, turn)

    return yield* Clips.serve("movie-sign-off", request, { isKept: false })
  })

/**
 * The manifest no longer offers streams, but an install from before that still asks. It asks ahead,
 * so it is told about a stream that is ready and nothing is looked for.
 */
const stream = (household: Household, type: StreamType, videoId: string, origin: string) =>
  Effect.gen(function* () {
    if (type === "movie" && Stremio.isSignOffId(videoId)) return json(Stremio.signOffStreams(origin))

    const { connectedAt } = yield* TorBoxAccount.status(household.id)
    const prepared = connectedAt === null ? null : yield* Streams.prepared({ householdId: household.id, type, videoId })

    return json(Stremio.preparedStreams(type, prepared, { origin, secret: household.secret }))
  })

// ---------------------------------------------------------------- routes

type Routed = Effect.Effect<Response, SqlError | NotFound, App>

/** The routes under the secret. Null when there is no such route, or not for this method. */
const route = (household: Household, path: ReadonlyArray<string>, request: Request): Routed | null => {
  const { origin } = new URL(request.url)
  const [name, first, second, third] = path

  if (name === "play" && path.length === 4 && isStreamType(first) && second && third) {
    return play(household, first, second, decoded(third), request)
  }

  if (name === "watch" && path.length === 3 && isStreamType(first) && second) {
    return Effect.flatMap(Playback.playPrepared(household.id, first, decoded(second), viewerOf(request)), (answer) => respond(answer, request))
  }

  if (name === "media" && path.length === 5 && first === "movie-sign-off" && second && third) {
    const [cycle, position] = [third, withoutEnding(path[4], ".mp4") ?? ""]

    return /^\d+$/.test(cycle) && /^\d+$/.test(position)
      ? signOff(household, second, { cycle: Number(cycle), position: Number(position) }, request)
      : null
  }

  if (request.method !== "GET") return null

  if (name === "manifest.json" && path.length === 1) return Effect.succeed(json(Stremio.manifest(household.id), 200, OPEN))

  if (name === "configure" && path.length === 1) {
    return Effect.succeed(new Response(null, { status: 302, headers: { location: `${origin}/households/${household.secret}` } }))
  }

  // Signed links from before /watch. They lasted a day, so any still about has run out.
  if (name === "resolve" && path.length === 2) {
    return Effect.succeed(refuse(410, "This stream is no longer available. Request the stream again."))
  }

  const id = withoutEnding(second, ".json")

  if (path.length !== 3 || !first || id === null) return null

  if (name === "catalog") return catalog(household, first, id, origin)

  if (name === "meta" && isStreamType(first)) return meta(household, first, decoded(id), origin)

  return name === "stream" && isStreamType(first) ? stream(household, first, decoded(id), origin) : null
}

export const handle = (request: Request): Effect.Effect<Response, never, App> => {
  if (request.method === "OPTIONS") {
    return Effect.succeed(new Response(null, { status: 204, headers: { ...OPEN, "access-control-allow-methods": "GET, HEAD, OPTIONS" } }))
  }

  if (request.method !== "GET" && request.method !== "HEAD") return Effect.succeed(refuse(405, "Not allowed."))

  const [secret = "", ...path] = new URL(request.url).pathname.slice(ADDON_PREFIX.length).split("/")

  return Effect.gen(function* () {
    const household = yield* Households.find(secret)

    return yield* route(household, path, request) ?? Effect.succeed(refuse(404, "Not found."))
  }).pipe(
    Effect.catchTag("NotFound", (error) => Effect.succeed(refuse(404, error.message))),
    Effect.catchCause((cause) => Effect.as(Effect.logError("An add-on request failed", cause), refuse(500, "Something went wrong. Try again."))),
  )
}
