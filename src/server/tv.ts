import { Data, DateTime, Effect, Random, Schema } from "effect"
import { effect } from "reylo/effect"
import { deferCurrent, episodesPassed, fillSchedule, isLopsided, moveTo, SCHEDULE_LENGTH, type ShowWindow, type Slot } from "~/domain/schedule"
import { atomically, type Bound, isRefusedBy } from "./atomically"
import type { Channel } from "./channels"
import { Invalid, NotFound } from "./errors"
import { timestamp } from "./households"
import addSlots from "./sql/tv/add_slots.sql"
import clearSlots from "./sql/tv/clear_slots.sql"
import clearState from "./sql/tv/clear.sql"
import clearUnavailable from "./sql/tv/clear_unavailable.sql"
import clearUnavailableShow from "./sql/tv/clear_unavailable_show.sql"
import listHistory from "./sql/tv/history.sql"
import isWaiting from "./sql/tv/is_waiting.sql"
import lastAdvance from "./sql/tv/last_advance.sql"
import markUnavailable from "./sql/tv/mark_unavailable.sql"
import markUndone from "./sql/tv/mark_undone.sql"
import moveState from "./sql/tv/move.sql"
import readProgress from "./sql/tv/progress.sql"
import remember from "./sql/tv/remember.sql"
import removeSlots from "./sql/tv/remove_slots.sql"
import listSchedule from "./sql/tv/schedule.sql"
import setProgress from "./sql/tv/set_progress.sql"
import listShows from "./sql/tv/shows.sql"
import listSlots from "./sql/tv/slots.sql"
import readState from "./sql/tv/state.sql"
import listUnavailable from "./sql/tv/unavailable.sql"

/**
 * A TV Channel: what is playing, what comes next, and how each show moves through its episodes.
 * src/domain/schedule.ts decides; this loads what it decides from and saves the result.
 *
 * Every change is read, decided and saved with the revision it was read at. If something else changed
 * the Channel in between, nothing is saved and the change is decided again.
 */

/** How long an episode without a source is left alone. It stays put off after that, until it plays. */
const RETRY_MINUTES = 5

/** How long after its last change a Channel may still be playing somewhere. */
const IN_USE_HOURS = 3

class Moved extends Data.TaggedError("Moved")<{}> {}

interface ProgressChange {
  readonly programme_id: string
  readonly before: string | null
  readonly after: string | null
}

interface Snapshot {
  readonly state: { readonly position: number; readonly seed: string; readonly revision: number } | null
  /** The Current Programme and the ones after it. */
  readonly slots: ReadonlyArray<Slot>
  readonly shows: ReadonlyArray<ShowWindow>
  /** Episodes that were put off. Each stays its show's next one until it has played. */
  readonly unavailable: ReadonlySet<string>
}

interface Plan {
  readonly slots: ReadonlyArray<Slot>
  readonly progress?: ReadonlyArray<ProgressChange>
  /** A new seed picks a different schedule from here on. */
  readonly seed?: string
  /** What else is written with the change. */
  readonly alongside?: ReadonlyArray<Bound>
}

const newSeed = Effect.map(Random.nextInt, String)

/** Reads the Channel, as if the changes of progress had already been saved. */
const read = (channel: Channel, changes: ReadonlyArray<ProgressChange> = []) =>
  Effect.gen(function* () {
    const [state, slots, shows, unavailable] = yield* atomically([
      readState.bindParams({ channel_id: channel.id }),
      listSlots.bindParams({ channel_id: channel.id }),
      listShows.bindParams({
        channel_id: channel.id,
        changes: changes.flatMap(({ after, ...change }) => (after === null ? [] : [{ ...change, after }])),
      }),
      listUnavailable.bindParams({ household_id: channel.householdId }),
    ])

    return { state, slots, shows, unavailable: new Set(unavailable.map((episode) => episode.videoId)) } satisfies Snapshot
  })

const save = (channel: Channel, { state }: Snapshot, { slots, progress = [], seed, alongside = [] }: Plan) =>
  Effect.gen(function* () {
    const now = yield* timestamp
    const [current] = slots
    const changes = progress.length === 0 ? [] : [setProgress.bindParams({ channel_id: channel.id, changes: progress })]

    if (!current) {
      if (!state) return yield* atomically([...changes, ...alongside])

      const read = { channel_id: channel.id, revision: state.revision, seed: state.seed }
      const [, cleared] = yield* atomically([clearSlots.bindParams(read), clearState.bindParams(read), ...changes, ...alongside])

      if (!cleared) return yield* new Moved()

      return
    }

    yield* atomically([
      moveState.bindParams({
        household_id: channel.householdId,
        channel_id: channel.id,
        position: current.position,
        seed: seed ?? state?.seed ?? (yield* newSeed),
        now,
        read_revision: state?.revision ?? null,
        read_seed: state?.seed ?? null,
      }),
      ...changes,
      removeSlots.bindParams({ channel_id: channel.id, slots: slots.map((slot) => ({ position: slot.position, video_id: slot.videoId })) }),
      addSlots.bindParams({
        household_id: channel.householdId,
        channel_id: channel.id,
        now,
        slots: slots.map((slot) => ({ position: slot.position, programme_id: slot.programmeId, video_id: slot.videoId })),
      }),
      ...alongside,
    ]).pipe(Effect.catchIf(isRefusedBy("channel_state.current_position"), () => Effect.fail(new Moved())))
  })

/** Runs a change again when another one got in first. */
const retried = <A, E, R>(change: Effect.Effect<A, E | Moved, R>) =>
  change.pipe(Effect.retry({ while: (error) => error instanceof Moved, times: 5 }), Effect.catchIf((error) => error instanceof Moved, Effect.die))

const fill = (
  { state, unavailable }: Snapshot,
  kept: ReadonlyArray<Slot>,
  shows: ReadonlyArray<ShowWindow>,
  seed: string,
): ReadonlyArray<Slot> => fillSchedule(kept, shows, { seed, position: state?.position ?? 0, unavailable })

/** The programmes after the current one, chosen again from the shows that can play now. */
const rebuilt = (snapshot: Snapshot, seed: string) => {
  const current = snapshot.slots.slice(0, 1).filter((slot) => snapshot.shows.some((show) => show.programmeId === slot.programmeId))

  return fill(snapshot, current, snapshot.shows, seed)
}

const rebuild = (channel: Channel, options: { readonly reseed?: boolean } = {}) =>
  retried(
    Effect.gen(function* () {
      const snapshot = yield* read(channel)
      const seed = options.reseed || !snapshot.state ? yield* newSeed : snapshot.state.seed

      yield* save(channel, snapshot, { slots: rebuilt(snapshot, seed), seed })
    }),
  )

/** Brings the schedule in line after a show was assigned, removed, paused or resumed. */
export const refresh = (channel: Channel) => rebuild(channel)

/**
 * The schedule for Stremio to play, when someone opens the Channel. Stremio plays on through the list it
 * gets here, so this is the moment to bring a show back that had been waiting for an episode. Not while
 * another device may be playing: the list that one opened would no longer match, and episodes be left out.
 */
export const open = (channel: Channel) =>
  Effect.gen(function* () {
    yield* retried(
      Effect.gen(function* () {
        const snapshot = yield* read(channel)

        if (!snapshot.state || !isLopsided(snapshot.slots, snapshot.shows)) return

        const quietSince = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { hours: IN_USE_HOURS }))

        if ((snapshot.state.changedAt ?? "") > quietSince) return

        const slots = rebuilt(snapshot, snapshot.state.seed)

        if (slots.some((slot, index) => slot.videoId !== snapshot.slots[index]?.videoId)) yield* save(channel, snapshot, { slots })
      }),
    )

    return yield* schedule(channel)
  })

/** Chooses the upcoming programmes again. The Current Programme and Show Progress stay. */
export const regenerate = (channel: Channel) => rebuild(channel, { reseed: true })

/** The Current Programme and what comes after it. Reading only, unless the Channel has not started yet. */
export const schedule = (channel: Channel, limit: number = SCHEDULE_LENGTH) =>
  Effect.gen(function* () {
    const stored = yield* effect(listSchedule, { channel_id: channel.id, limit })

    if (stored.length > 0) return stored

    yield* refresh(channel)

    return yield* effect(listSchedule, { channel_id: channel.id, limit })
  })

export type ScheduledProgramme = Effect.Success<ReturnType<typeof schedule>>[number]

/** The shows whose next episode was put off. */
const waitingShows = ({ shows, unavailable }: Snapshot) =>
  shows.filter(({ videoIds: [next] }) => next !== undefined && unavailable.has(next))

/** Moves the Channel to one of its upcoming programmes. What it passes counts as watched: see `moveTo`. */
export const advanceTo = (channel: Channel, videoId: string) =>
  retried(
    Effect.gen(function* () {
      const snapshot = yield* read(channel)
      const { state, slots, shows } = snapshot
      const index = slots.findIndex((slot) => slot.videoId === videoId)
      const [previous] = slots

      if (!state || !previous || index < 1) return

      // Where the show may go on past the episode it waited for, that one is passed like any other.
      const putOff = new Set(waitingShows(snapshot).flatMap(({ programmeId, videoIds: [, after] }) => (after === videoId ? [] : [programmeId])))
      const { watched, slots: kept } = moveTo(slots, index, putOff)
      const [target] = kept

      if (!target) return

      const moved = shows.map((show) => ({ ...show, videoIds: show.videoIds.slice(episodesPassed(show, watched)) }))

      const progress = shows.flatMap((show, at): ReadonlyArray<ProgressChange> => {
        const before = show.videoIds[0] ?? null
        const after = moved[at]?.videoIds[0] ?? null

        return before === after ? [] : [{ programme_id: show.programmeId, before, after }]
      })

      yield* save(channel, snapshot, {
        slots: fill(snapshot, kept, moved, state.seed),
        progress,
        alongside: [
          remember.bindParams({
            id: crypto.randomUUID(),
            household_id: channel.householdId,
            channel_id: channel.id,
            from_position: previous.position,
            target_position: target.position,
            previous_programme_id: previous.programmeId,
            previous_video_id: previous.videoId,
            target_programme_id: target.programmeId,
            target_video_id: target.videoId,
            progress_before: JSON.stringify(Object.fromEntries(progress.map((change) => [change.programme_id, change.before]))),
            progress_after: JSON.stringify(Object.fromEntries(progress.map((change) => [change.programme_id, change.after]))),
            now: yield* timestamp,
          }),
        ],
      })
    }),
  )

/** Puts off the Current Programme because it has no source right now. It comes back after two others. */
export const defer = (channel: Channel, videoId: string) =>
  retried(
    Effect.gen(function* () {
      const snapshot = yield* read(channel)
      const [current] = snapshot.slots

      if (!snapshot.state || !current || current.videoId !== videoId) return

      const now = yield* DateTime.now

      const unavailable = markUnavailable.bindParams({
        household_id: channel.householdId,
        programme_id: current.programmeId,
        video_id: videoId,
        now: DateTime.formatIso(now),
        retry_at: DateTime.formatIso(DateTime.add(now, { minutes: RETRY_MINUTES })),
      })

      const after = { ...snapshot, unavailable: new Set([...snapshot.unavailable, videoId]) }

      // With no other show to play, the Channel stays here until Stremio asks for the next one.
      const kept = deferCurrent(snapshot.slots) ?? snapshot.slots

      yield* save(channel, snapshot, { slots: fill(after, kept, snapshot.shows, snapshot.state.seed), alongside: [unavailable] })
    }),
  )

export const markAvailable = (channel: Channel, videoId: string) =>
  effect(clearUnavailable, { household_id: channel.householdId, video_id: videoId })

/**
 * Whether the episode's show waits for one that was put off. Stremio goes on playing the list it opened
 * before that, so it asks for the show's later episodes. Playing one would leave out the one put off, so
 * that happens only when no other show can play either, and then with the very next one.
 */
export const isWaitingForAnother = (channel: Channel, videoId: string) =>
  Effect.gen(function* () {
    const waiting = yield* effect(isWaiting, {
      household_id: channel.householdId,
      channel_id: channel.id,
      video_id: videoId,
      now: yield* timestamp,
    })

    if (!waiting) return false

    const snapshot = yield* read(channel)
    const stuck = waitingShows(snapshot)
    const playing = snapshot.slots.slice(0, 1).find((slot) => !snapshot.unavailable.has(slot.videoId))?.videoId

    // The episode playing now does not count: a show at its last one has nothing after it.
    const canAnotherPlay = snapshot.shows.some(({ videoIds: [next, after] }) => {
      const upcoming = next === playing ? after : next

      return upcoming !== undefined && !snapshot.unavailable.has(upcoming)
    })

    const isNext = stuck.some(({ videoIds: [, after] }) => after === videoId)
    const isListed = snapshot.slots.some((slot) => slot.videoId === videoId)

    return canAnotherPlay || !isNext || !isListed
  })

/** Whether one of the Channel's shows has the episode ahead of it. An older list may name it when the schedule does not. */
export const isStillToCome = (channel: Channel, videoId: string) =>
  Effect.map(read(channel), ({ shows }) => shows.some(({ videoIds }) => videoIds.includes(videoId)))

// ---------------------------------------------------------------- corrections by a Parent

/** Makes an episode the show's next one. What is playing is not interrupted. */
export const correctProgress = (channel: Channel, programmeId: string, videoId: string) =>
  retried(
    Effect.gen(function* () {
      const stored = yield* effect(readProgress, { channel_id: channel.id, programme_id: programmeId, video_id: videoId })

      if (!stored) return yield* new Invalid({ reason: "Choose an episode of this show that is out." })

      const progress = [{ programme_id: programmeId, before: stored.videoId, after: videoId }]
      const snapshot = yield* read(channel, progress)
      const show = snapshot.shows.find((window) => window.programmeId === programmeId)

      // A paused show is not among them, and its progress can change without changing the schedule.
      if (show && show.videoIds[0] !== videoId) return yield* new Moved()

      const seed = snapshot.state?.seed ?? (yield* newSeed)

      yield* save(channel, snapshot, {
        slots: rebuilt(snapshot, seed),
        seed,
        progress,
        alongside: [clearUnavailableShow.bindParams({ household_id: channel.householdId, programme_id: programmeId })],
      })
    }),
  )

const Progress = Schema.fromJsonString(Schema.Record(Schema.String, Schema.NullOr(Schema.String)))

/** Goes back to the programme before the last advance, with the progress its shows had then. */
export const undo = (channel: Channel) =>
  retried(
    Effect.gen(function* () {
      const last = yield* effect(lastAdvance, { channel_id: channel.id })

      if (!last) return yield* new NotFound({ what: "An advance to undo" })

      const before = yield* Effect.orDie(Schema.decodeUnknownEffect(Progress)(last.before))
      const after = yield* Effect.orDie(Schema.decodeUnknownEffect(Progress)(last.after))

      // Progress a Parent has corrected since is no longer what the advance left, so it stays corrected.
      const progress = Object.entries(before).map(([id, videoId]) => ({ programme_id: id, before: after[id] ?? null, after: videoId }))
      const snapshot = yield* read(channel, progress)
      const { state, shows } = snapshot

      if (!state) return yield* new Moved()

      const previous = { position: last.fromPosition, programmeId: last.programmeId, videoId: last.videoId }
      const kept = shows.some((show) => show.programmeId === previous.programmeId) ? [previous] : []

      yield* save(channel, snapshot, {
        slots: fillSchedule(kept, shows, { seed: state.seed, position: last.fromPosition, unavailable: snapshot.unavailable }),
        progress,
        alongside: [markUndone.bindParams({ id: last.id, now: yield* timestamp })],
      })
    }),
  )

/** What the Parent sees of a TV Channel. */
export const overview = (channel: Channel) =>
  Effect.gen(function* () {
    const programmes = yield* schedule(channel)

    const { recentPlayback, last } = yield* Effect.all({
      recentPlayback: effect(listHistory, { channel_id: channel.id }),
      last: effect(lastAdvance, { channel_id: channel.id }),
    })

    return { schedule: programmes, recentPlayback, canUndo: last !== null }
  })
