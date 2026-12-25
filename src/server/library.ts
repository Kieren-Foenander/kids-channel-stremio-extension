import { Effect } from "effect"
import { effect } from "reylo/effect"
import { channelTypeFor, type ChannelType, firstEpisode, type ProgrammeType } from "~/domain/content"
import { atomically, isRefusedBy } from "./atomically"
import * as Channels from "./channels"
import type { Channel } from "./channels"
import * as Cinemeta from "./cinemeta"
import { Invalid, NotFound } from "./errors"
import { timestamp } from "./households"
import * as Movies from "./movies"
import addProgramme from "./sql/library/add.sql"
import addEpisodes from "./sql/library/add_episodes.sql"
import assign from "./sql/library/assign.sql"
import listAssignedChannels from "./sql/library/assigned_channels.sql"
import listAssignments from "./sql/library/assignments.sql"
import countProgrammes from "./sql/library/counts.sql"
import listEpisodes from "./sql/library/episodes.sql"
import findProgramme from "./sql/library/find.sql"
import findByTitle from "./sql/library/find_by_title.sql"
import listProgrammes from "./sql/library/list.sql"
import pauseShow from "./sql/library/pause.sql"
import removeProgramme from "./sql/library/remove.sql"
import removeSlots from "./sql/library/remove_slots.sql"
import unassign from "./sql/library/unassign.sql"
import * as TorBoxAccount from "./torbox-account"
import * as Tv from "./tv"

/** The Approved Library: what the Parent has approved, and which Channels play it. */

const ALREADY_APPROVED = "This programme is already in the Approved Library."

const refresh = (channel: Channel) => (channel.type === "tv" ? Tv.refresh(channel) : Movies.refresh(channel))

export const counts = (householdId: string) => effect(countProgrammes, { household_id: householdId })

/** Every approved programme with the Channels it is on. Episodes are left to `detail`. */
export const list = (householdId: string) =>
  Effect.gen(function* () {
    const [programmes, assignments] = yield* atomically([
      listProgrammes.bindParams({ household_id: householdId }),
      listAssignments.bindParams({ household_id: householdId, programme_id: null }),
    ])

    const byProgramme = Map.groupBy(assignments, (assignment) => assignment.programmeId)

    return programmes.map((programme) => ({ ...programme, assignments: byProgramme.get(programme.id) ?? [] }))
  })

const find = (householdId: string, id: string) =>
  Effect.gen(function* () {
    const programme = yield* effect(findProgramme, { id, household_id: householdId })

    return programme ?? (yield* new NotFound({ what: "This programme" }))
  })

export const detail = (householdId: string, id: string) =>
  Effect.gen(function* () {
    const programme = yield* find(householdId, id)

    const { episodes, assignments } = yield* Effect.all({
      episodes: programme.type === "show" ? effect(listEpisodes, { imdb_id: programme.imdbId }) : Effect.succeed([]),
      assignments: effect(listAssignments, { household_id: householdId, programme_id: id }),
    })

    return { ...programme, episodes, assignments }
  })

// ---------------------------------------------------------------- Channel Assignments

/** A Channel to play a programme on, and for a show the episode to start from: its first one, unless given. */
export interface Placement {
  readonly channelId: string
  readonly startingEpisodeId?: string | undefined
}

const channelsFor = (householdId: string, type: ProgrammeType, placements: ReadonlyArray<Placement>) =>
  Effect.gen(function* () {
    const wanted: ChannelType = channelTypeFor(type)
    const channels = (yield* Channels.list(householdId)).filter((channel) => channel.type === wanted)

    return yield* Effect.forEach(placements, ({ channelId }) => {
      const channel = channels.find((each) => each.id === channelId)

      return channel
        ? Effect.succeed(channel)
        : Effect.fail(new Invalid({ reason: `Choose ${wanted === "tv" ? "TV" : "Movie"} Channels of this Household.` }))
    })
  })

interface Start {
  readonly channel_id: string
  readonly next_video_id: string | null
}

const startsFor = (
  type: ProgrammeType,
  episodes: ReadonlyArray<{ readonly id: string; readonly season: number; readonly episode: number }>,
  placements: ReadonlyArray<Placement>,
) =>
  Effect.forEach(placements, ({ channelId, startingEpisodeId }): Effect.Effect<Start, Invalid> => {
    if (type === "movie") return Effect.succeed({ channel_id: channelId, next_video_id: null })

    const start = startingEpisodeId === undefined ? firstEpisode(episodes) : episodes.find((episode) => episode.id === startingEpisodeId)

    return start
      ? Effect.succeed({ channel_id: channelId, next_video_id: start.id })
      : Effect.fail(new Invalid({ reason: "Choose a starting episode that is out." }))
  })

/** Adds a title from Cinemeta to the library and to the chosen Channels. */
export const approve = (
  householdId: string,
  { type, imdbId, placements }: { readonly type: ProgrammeType; readonly imdbId: string; readonly placements: ReadonlyArray<Placement> },
) =>
  Effect.gen(function* () {
    if (yield* effect(findByTitle, { household_id: householdId, type, imdb_id: imdbId })) {
      return yield* new Invalid({ reason: ALREADY_APPROVED })
    }

    const channels = yield* channelsFor(householdId, type, placements)
    const title = yield* Cinemeta.detail(type, imdbId)

    if (!title) return yield* new NotFound({ what: "This programme" })

    if (type === "show" && title.episodes.length === 0) {
      return yield* new Invalid({ reason: "None of this show's regular episodes are out yet." })
    }

    const id = crypto.randomUUID()
    const now = yield* timestamp

    yield* atomically([
      addProgramme.bindParams({
        id,
        household_id: householdId,
        imdb_id: imdbId,
        type,
        title: title.title,
        description: title.description,
        poster: title.poster,
        background: title.background,
        release_info: title.releaseInfo,
        genres: JSON.stringify(title.genres),
        imdb_rating: title.imdbRating,
        now,
      }),
      ...(type === "show" ? [addEpisodes.bindParams({ imdb_id: imdbId, episodes: title.episodes })] : []),
      assign.bindParams({ programme_id: id, assignments: yield* startsFor(type, title.episodes, placements), now }),
    ]).pipe(
      Effect.catchIf(isRefusedBy("approved_programmes.imdb_id"), () => Effect.fail(new Invalid({ reason: ALREADY_APPROVED }))),
    )

    yield* Effect.forEach(channels, refresh, { discard: true })

    return { id }
  })

/** Takes the programme out of the library, and off every Channel. */
export const remove = (householdId: string, id: string) =>
  Effect.gen(function* () {
    const programme = yield* find(householdId, id)
    const assigned = yield* effect(listAssignedChannels, { programme_id: id })
    const channels = yield* channelsFor(householdId, programme.type, assigned)

    yield* TorBoxAccount.releasing(householdId, effect(removeProgramme, { id }))
    yield* Effect.forEach(channels, refresh, { discard: true })
  })

/** Sets which Channels play the programme. Without any, it leaves the library. */
export const place = (householdId: string, id: string, placements: ReadonlyArray<Placement>) =>
  Effect.gen(function* () {
    if (placements.length === 0) return yield* remove(householdId, id)

    const programme = yield* find(householdId, id)

    yield* channelsFor(householdId, programme.type, placements)

    const before = new Set((yield* effect(listAssignedChannels, { programme_id: id })).map((each) => each.channelId))
    const added = placements.filter(({ channelId }) => !before.has(channelId))
    const removed = [...before].filter((channelId) => !placements.some((placement) => placement.channelId === channelId))

    if (added.length === 0 && removed.length === 0) return

    const episodes = programme.type === "show" ? yield* effect(listEpisodes, { imdb_id: programme.imdbId }) : []

    yield* atomically([
      unassign.bindParams({ programme_id: id, channel_ids: removed }),
      removeSlots.bindParams({ programme_id: id, channel_ids: removed }),
      assign.bindParams({
        programme_id: id,
        assignments: yield* startsFor(programme.type, episodes, added),
        now: yield* timestamp,
      }),
    ])

    const changed = [...added.map(({ channelId }) => ({ channelId })), ...removed.map((channelId) => ({ channelId }))]

    yield* Effect.forEach(yield* channelsFor(householdId, programme.type, changed), refresh, { discard: true })
  })

/** Leaves a show out of the Channel's schedule for a while. Show Progress stays. */
export const setPaused = (channel: Channel, programmeId: string, isPaused: boolean) =>
  Effect.gen(function* () {
    const paused = yield* effect(pauseShow, {
      channel_id: channel.id,
      programme_id: programmeId,
      paused_at: isPaused ? yield* timestamp : null,
    })

    if (!paused) return yield* new NotFound({ what: "This show" })

    yield* Tv.refresh(channel)
  })
