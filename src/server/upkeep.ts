import { Clock, DateTime, Effect, Option, type Redacted } from "effect"
import { effect } from "reylo/effect"
import { atomically } from "./atomically"
import * as Cinemeta from "./cinemeta"
import { timestamp } from "./households"
import addEpisodes from "./sql/library/add_episodes.sql"
import listEpisodes from "./sql/library/episodes.sql"
import dropStream from "./sql/streams/remove.sql"
import dropBans from "./sql/upkeep/bans.sql"
import continueShow from "./sql/upkeep/continue_show.sql"
import listExpiredStreams from "./sql/upkeep/expired_streams.sql"
import listFinishedChannels from "./sql/upkeep/finished_channels.sql"
import markChecked from "./sql/upkeep/mark_checked.sql"
import dropCycles from "./sql/upkeep/movie_cycles.sql"
import dropMovieHistory from "./sql/upkeep/movie_history.sql"
import dropPinAttempts from "./sql/upkeep/pin_attempts.sql"
import dropRuns from "./sql/upkeep/preparation_runs.sql"
import listShowsToCheck from "./sql/upkeep/shows_to_check.sql"
import dropStreams from "./sql/upkeep/streams.sql"
import dropTvHistory from "./sql/upkeep/tv_history.sql"
import dropUnavailable from "./sql/upkeep/unavailable.sql"
import * as Streams from "./streams"
import * as TorBoxAccount from "./torbox-account"
import * as Tv from "./tv"

/** What the cron triggers do besides preparing programmes: new episodes, old torrents and old rows. */

/** Once a day for each show, spread over the quarter-hours. */
const SHOWS_CHECKED = 10

const TORRENTS_TIDIED = 20

/**
 * Asks Cinemeta for episodes that have come out since a show was approved. A Channel that had
 * played the show to its end goes on with the first new one.
 */
const checkShow = (imdbId: string) =>
  Effect.gen(function* () {
    // Marked first, so a show Cinemeta has trouble with waits a day like any other.
    yield* effect(markChecked, { imdb_id: imdbId, now: yield* timestamp })

    const show = yield* Cinemeta.detail("show", imdbId)
    const before = yield* effect(listEpisodes, { imdb_id: imdbId })
    const last = before.at(-1)

    if (!show || show.episodes.length === 0) return

    const next = show.episodes.find(
      ({ season, episode }) => last === undefined || season > last.season || (season === last.season && episode > last.episode),
    )

    if (!next) return yield* effect(addEpisodes, { imdb_id: imdbId, episodes: show.episodes })

    const [channels] = yield* atomically([
      listFinishedChannels.bindParams({ imdb_id: imdbId }),
      addEpisodes.bindParams({ imdb_id: imdbId, episodes: show.episodes }),
      continueShow.bindParams({ imdb_id: imdbId, video_id: next.id }),
    ])

    yield* Effect.forEach(channels, Tv.refresh, { discard: true })
  })

export const findNewEpisodes = Effect.gen(function* () {
  const before = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { days: 1 }))

  yield* Effect.forEach(
    yield* effect(listShowsToCheck, { before, limit: SHOWS_CHECKED }),
    ({ imdbId }) => Effect.catchCause(checkShow(imdbId), (cause) => Effect.logWarning("A show was not checked for new episodes", imdbId, cause)),
    { discard: true },
  )
})

/**
 * Deletes torrents we added that no stream has used for a while. A stream still wanted is renewed
 * by a Preparation Run soon after it expires, so the ones that are hours past it are not.
 */
export const tidyTorrents = Effect.gen(function* () {
  const before = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { hours: 6 }))
  const tokens = new Map<string, Option.Option<Redacted.Redacted>>()

  for (const stream of yield* effect(listExpiredStreams, { before, limit: TORRENTS_TIDIED })) {
    const token = tokens.get(stream.householdId) ?? (yield* TorBoxAccount.token(stream.householdId))

    tokens.set(stream.householdId, token)

    yield* Option.match(token, {
      onSome: (some) => Streams.discard(some, { ...stream, wasAdded: true }),
      onNone: () =>
        Effect.asVoid(
          effect(dropStream, {
            household_id: stream.householdId,
            type: stream.type,
            video_id: stream.videoId,
            torrent_id: stream.torrentId,
            stale_at: stream.staleAt,
          }),
        ),
    })
  }
})

/** Daily: deletes rows nothing reads any more, over all Households at once. */
export const dropOldRows = Effect.gen(function* () {
  const now = yield* DateTime.now
  const at = DateTime.formatIso(now)

  yield* atomically([
    dropTvHistory.bindParams(),
    dropMovieHistory.bindParams(),
    dropCycles.bindParams(),
    dropRuns.bindParams(),
    dropBans.bindParams({ now: at }),
    dropUnavailable.bindParams({ now: at }),
    dropStreams.bindParams({ now: at, week_ago: DateTime.formatIso(DateTime.subtract(now, { days: 7 })) }),
    dropPinAttempts.bindParams({ before: Math.floor((yield* Clock.currentTimeMillis) / 1000) - 86_400 }),
  ])
})
