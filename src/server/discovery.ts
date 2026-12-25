import { Effect, Option, Schema, SchemaTransformation } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { type Candidate, isRelease, qualityFrom, rankCandidates, type Wanted } from "~/domain/releases"
import { Amount, listOf, orNull, present, Text } from "./lenient"
import { Settings } from "./services"

/** Finds torrents for a programme in two public indexes: Zilean, by IMDb id, and Knaben, by name. */

const LIMIT_MS = 10_000

const InfoHash = Schema.Trim.pipe(
  Schema.decodeTo(Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-z2-7]{32})$/)), SchemaTransformation.toLowerCase()),
)

const ZileanEntries = listOf(
  Schema.Struct({
    raw_title: Text,
    info_hash: InfoHash,
    resolution: orNull(Text),
    seasons: orNull(listOf(Amount)),
    episodes: orNull(listOf(Amount)),
  }),
)

type ZileanEntry = NonNullable<(typeof ZileanEntries.Type)[number]>

const KnabenHits = Schema.Struct({
  hits: listOf(Schema.Struct({ title: Text, hash: orNull(InfoHash), magnetUrl: orNull(Text), seeders: orNull(Amount) })),
})

const hashInMagnet = (magnet: string): string | null => {
  const topic = URL.canParse(magnet) ? new URL(magnet).searchParams.get("xt") : null

  return Option.getOrNull(Schema.decodeUnknownOption(InfoHash)(topic?.replace(/^urn:btih:/i, "")))
}

const magnetFor = (hash: string, title: string) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`

/** Zilean says which seasons and episodes a release holds. A season pack names its season and no episodes. */
const holdsEpisode = ({ seasons, episodes }: ZileanEntry, { season, episode }: NonNullable<Wanted["episode"]>) =>
  present(seasons).includes(season) && (present(episodes).length === 0 || present(episodes).includes(episode))

const fromZilean = (entries: typeof ZileanEntries.Type, wanted: Wanted): ReadonlyArray<Candidate> =>
  present(entries).flatMap((entry, rank): ReadonlyArray<Candidate> => {
    const { raw_title: title, info_hash: infoHash, resolution } = entry

    // It was found by IMDb id, so a movie needs no check of its name here. Its files still get one.
    if (wanted.episode && !holdsEpisode(entry, wanted.episode) && !isRelease(title, wanted)) return []

    return [{ infoHash, magnet: magnetFor(infoHash, title), title, quality: qualityFrom(title, resolution ?? ""), seeders: 0, rank }]
  })

const fromKnaben = ({ hits }: typeof KnabenHits.Type, wanted: Wanted): ReadonlyArray<Candidate> =>
  present(hits).flatMap(({ title, hash, magnetUrl, seeders }, rank): ReadonlyArray<Candidate> => {
    const infoHash = hash ?? hashInMagnet(magnetUrl ?? "")

    if (!infoHash || !isRelease(title, wanted)) return []

    const magnet = magnetUrl ?? magnetFor(infoHash, title)

    return [{ infoHash, magnet, title, quality: qualityFrom(title), seeders: Math.max(0, seeders ?? 0), rank }]
  })

const pad = (value: number) => String(value).padStart(2, "0")

const namesFor = ({ title, year, episode }: Wanted): ReadonlyArray<string> => {
  if (!episode) return [year === null ? title : `${title} ${year}`]

  // The episode on its own, and the season it is in, which is often one torrent.
  return [`${title} S${pad(episode.season)}E${pad(episode.episode)}`, `${title} S${pad(episode.season)}`]
}

/** Candidates best first, and whether every index and at least one of them answered. */
export const discover = (wanted: Wanted, limitMs: number) =>
  Effect.gen(function* () {
    const { origins } = yield* Settings
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)

    const ask = <S extends Schema.ConstraintDecoder<unknown>>(
      request: HttpClientRequest.HttpClientRequest,
      schema: S,
      candidatesFrom: (found: S["Type"], wanted: Wanted) => ReadonlyArray<Candidate>,
    ) =>
      client.execute(request).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
        Effect.timeout(Math.max(1, Math.min(limitMs, LIMIT_MS))),
        Effect.map((found) => candidatesFrom(found, wanted)),
        Effect.tapError((error) => Effect.logWarning("A search for sources failed", error)),
        Effect.option,
      )

    const byId = new URL("/dmm/filtered", origins.zilean)
    byId.searchParams.set("ImdbId", wanted.imdbId)

    if (wanted.episode) {
      byId.searchParams.set("Season", String(wanted.episode.season))
      byId.searchParams.set("Episode", String(wanted.episode.episode))
    }

    const byName = (query: string) =>
      HttpClientRequest.post(new URL("/v1", origins.knaben)).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          search_type: "100%",
          search_field: "title",
          query,
          order_by: "seeders",
          order_direction: "desc",
          size: 50,
          hide_unsafe: true,
          hide_xxx: true,
        }),
      )

    const answers = yield* Effect.all(
      [ask(HttpClientRequest.get(byId), ZileanEntries, fromZilean), ...namesFor(wanted).map((name) => ask(byName(name), KnabenHits, fromKnaben))],
      { concurrency: "unbounded" },
    )

    return {
      candidates: rankCandidates(answers.flatMap(Option.getOrElse((): ReadonlyArray<Candidate> => []))),
      allAnswered: answers.every(Option.isSome),
      anyAnswered: answers.some(Option.isSome),
    }
  })
