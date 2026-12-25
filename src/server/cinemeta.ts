import { Clock, Effect, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { Episode, ProgrammeType, Title, TitleDetail } from "~/domain/content"
import { Unavailable } from "./errors"
import { listOf, orNull, present, Text } from "./lenient"
import { Settings } from "./services"

/** Cinemeta, Stremio's own catalogue: finds shows and movies, and lists a show's episodes. */

const Video = Schema.Struct({
  id: Text,
  season: Schema.Int,
  episode: Schema.Int,
  title: orNull(Text),
  name: orNull(Text),
  released: Text,
  overview: orNull(Text),
})

const Meta = Schema.Struct({
  id: orNull(Text),
  imdb_id: orNull(Text),
  name: Text,
  description: orNull(Text),
  poster: orNull(Text),
  background: orNull(Text),
  releaseInfo: orNull(Text),
  year: orNull(Text),
  genres: orNull(listOf(Text)),
  imdbRating: orNull(Text),
  runtime: orNull(Text),
  videos: orNull(listOf(Video)),
})

const Found = Schema.Struct({ metas: listOf(Meta) })

const One = Schema.Struct({ meta: Meta })

const IMDB_ID = /^tt\d+$/

/** Cinemeta writes a runtime as "86 min", "1h26min" or "2h". */
export const runtimeMinutes = (value: string | null): number | null => {
  const match = /^(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?|s)?)?)?$/i.exec(value ?? "")
  const minutes = Number(match?.[1] ?? 0) * 60 + Number(match?.[2] ?? 0)

  return minutes > 0 ? minutes : null
}

const titleFrom = (meta: typeof Meta.Type, type: ProgrammeType): Title | null => {
  const id = meta.imdb_id ?? meta.id

  if (!id || !IMDB_ID.test(id)) return null

  return {
    id,
    type,
    title: meta.name,
    description: meta.description,
    poster: meta.poster,
    background: meta.background,
    releaseInfo: meta.releaseInfo ?? meta.year,
    genres: present(meta.genres),
    imdbRating: meta.imdbRating,
  }
}

/** The regular episodes that are out, in order. Specials are season 0, and Cinemeta lists some episodes twice. */
const episodesFrom = (videos: ReadonlyArray<typeof Video.Type>, imdbId: string, now: number): ReadonlyArray<Episode> => {
  const episodes = new Map<string, Episode>()

  for (const video of videos) {
    const title = video.title ?? video.name

    if (!title || !video.id.startsWith(`${imdbId}:`) || video.season < 1 || video.episode < 1) continue

    const { id, season, episode, released } = video
    const place = `${season}:${episode}`

    if (!(Date.parse(released) <= now) || episodes.has(place)) continue

    episodes.set(place, { id, season, episode, title, released, overview: video.overview })
  }

  return [...episodes.values()].toSorted((left, right) => left.season - right.season || left.episode - right.episode)
}

const ask = (path: string) =>
  Effect.gen(function* () {
    const { origins } = yield* Settings
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const response = yield* client.execute(HttpClientRequest.get(new URL(path, origins.cinemeta)))

    return yield* response.json
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.tapError((error) => Effect.logWarning("Cinemeta did not answer", path, error)),
    Effect.mapError(() => new Unavailable({ service: "Cinemeta" })),
  )

export const search = (query: string) =>
  Effect.gen(function* () {
    const found = (kind: string, type: ProgrammeType) =>
      Effect.map(ask(`/catalog/${kind}/top/search=${encodeURIComponent(query)}.json`), (body) =>
        Option.match(Schema.decodeUnknownOption(Found)(body), {
          onNone: () => [],
          onSome: ({ metas }) => present(metas).flatMap((meta) => titleFrom(meta, type) ?? []),
        }),
      )

    const [shows, movies] = yield* Effect.all([found("series", "show"), found("movie", "movie")], { concurrency: 2 })

    return [...shows, ...movies]
  })

/** A show with its episodes, or a movie. Null when Cinemeta does not have it. */
export const detail = (type: ProgrammeType, imdbId: string) =>
  Effect.gen(function* () {
    const body = yield* ask(`/meta/${type === "show" ? "series" : "movie"}/${encodeURIComponent(imdbId)}.json`)

    const meta = Option.getOrNull(Schema.decodeUnknownOption(One)(body))?.meta
    const title = meta && titleFrom(meta, type)

    if (!title || title.id !== imdbId) return null

    return {
      ...title,
      runtimeMinutes: runtimeMinutes(meta.runtime),
      episodes: type === "show" ? episodesFrom(present(meta.videos), imdbId, yield* Clock.currentTimeMillis) : [],
    } satisfies TitleDetail
  })
