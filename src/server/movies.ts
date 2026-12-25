import { Data, DateTime, Duration, Effect, Option, Random } from "effect"
import { effect } from "reylo/effect"
import { firstCycle, nextCycle, type Turn, withNewMovies } from "~/domain/rotation"
import { atomically, type Bound, isRefusedBy } from "./atomically"
import type { Channel } from "./channels"
import { timestamp } from "./households"
import addTurns from "./sql/movies/add_turns.sql"
import listAssigned from "./sql/movies/assigned.sql"
import clearState from "./sql/movies/clear.sql"
import clearTurns from "./sql/movies/clear_turns.sql"
import listHistory from "./sql/movies/history.sql"
import moveState from "./sql/movies/move.sql"
import remember from "./sql/movies/remember.sql"
import removeTurns from "./sql/movies/remove_turns.sql"
import listRotation from "./sql/movies/rotation.sql"
import startMovie from "./sql/movies/start.sql"
import readState from "./sql/movies/state.sql"
import listTurns from "./sql/movies/turns.sql"

/**
 * A Movie Channel: one movie at a time, each once in a cycle. src/domain/rotation.ts decides the
 * order; this loads what it decides from and saves the result, guarded by the revision it was read at
 * as src/server/tv.ts does.
 */

const UNKNOWN_RUNTIME_MINUTES = 120

/** The credits start before the runtime is up. */
const WATCHED_SHARE = 0.9

/** How long a movie the Channel has moved on from can still be asked for, by a player that is seeking in it. */
const REPLAY_WINDOW = Duration.hours(12)

class Moved extends Data.TaggedError("Moved")<{}> {}

const newSeed = Effect.map(Random.nextInt, String)

const read = (channel: Channel) =>
  Effect.gen(function* () {
    const [state, turns, assigned] = yield* atomically([
      readState.bindParams({ channel_id: channel.id }),
      listTurns.bindParams({ channel_id: channel.id }),
      listAssigned.bindParams({ channel_id: channel.id }),
    ])

    return { state, turns, movies: assigned.map((movie) => movie.programmeId) }
  })

type Snapshot = Effect.Success<ReturnType<typeof read>>

type State = NonNullable<Snapshot["state"]>

/** Where the Channel is: which cycle, at which turn, and the order of that cycle. */
interface Place {
  readonly cycle: number
  readonly position: number
  readonly turns: ReadonlyArray<Turn>
  /** When the Current Programme counts as watched, once it has started. */
  readonly finishesAt: string | null
}

const save = (
  channel: Channel,
  state: Snapshot["state"],
  { cycle, position, turns, finishesAt }: Place,
  { seed, alongside = [] }: { readonly seed: string; readonly alongside?: ReadonlyArray<Bound> },
) =>
  Effect.gen(function* () {
    const rows = turns.map((turn) => ({ position: turn.position, programme_id: turn.programmeId }))

    yield* atomically([
      moveState.bindParams({
        household_id: channel.householdId,
        channel_id: channel.id,
        cycle,
        position,
        seed,
        now: yield* timestamp,
        read_revision: state?.revision ?? null,
        read_seed: state?.seed ?? null,
        finishes_at: finishesAt,
      }),
      removeTurns.bindParams({ channel_id: channel.id, cycle, turns: rows }),
      addTurns.bindParams({ household_id: channel.householdId, channel_id: channel.id, cycle, turns: rows }),
      ...alongside,
    ]).pipe(Effect.catchIf(isRefusedBy("movie_channel_state.current_position"), () => Effect.fail(new Moved())))
  })

const clear = (channel: Channel, state: State) =>
  Effect.gen(function* () {
    const read = { channel_id: channel.id, revision: state.revision, seed: state.seed }
    const [, cleared] = yield* atomically([clearTurns.bindParams(read), clearState.bindParams(read)])

    if (!cleared) return yield* new Moved()
  })

/** Runs a change again when another one got in first. */
const retried = <A, E, R>(change: Effect.Effect<A, E | Moved, R>) =>
  change.pipe(Effect.retry({ while: (error) => error instanceof Moved, times: 5 }), Effect.catchIf((error) => error instanceof Moved, Effect.die))

/** The first turn at or after a position, or the start of the next cycle when none is left. */
const placeFrom = (state: State, turns: ReadonlyArray<Turn>, movies: ReadonlyArray<string>, position: number): Place => {
  const next = turns.find((turn) => turn.position >= position)

  if (next) {
    return { cycle: state.cycle, position: next.position, turns, finishesAt: next.position === state.position ? state.finishesAt : null }
  }

  const cycle = state.cycle + 1

  return { cycle, position: 0, turns: nextCycle(movies, turns, `${state.seed}:${cycle}`), finishesAt: null }
}

/** Brings the rotation in line with the movies that are assigned now. */
export const refresh = (channel: Channel) =>
  retried(
    Effect.gen(function* () {
      const { state, turns, movies } = yield* read(channel)

      if (!state) {
        if (movies.length === 0) return

        const seed = yield* newSeed

        return yield* save(channel, state, { cycle: 0, position: 0, turns: firstCycle(movies, seed), finishesAt: null }, { seed })
      }

      if (movies.length === 0) return yield* clear(channel, state)

      const kept = turns.filter((turn) => movies.includes(turn.programmeId))
      const present = new Set(kept.map((turn) => turn.programmeId))
      const added = movies.filter((id) => !present.has(id))
      const isPlaying = kept.some((turn) => turn.position === state.position)

      if (added.length === 0 && kept.length === turns.length && isPlaying) return

      const seed = `${state.seed}:${state.cycle}`
      const current = isPlaying ? state.position : state.position - 1
      const all = withNewMovies(kept, added, { seed, current }).toSorted((left, right) => left.position - right.position)

      yield* save(channel, state, placeFrom(state, all, movies, state.position), { seed: state.seed })
    }),
  )

/** The Current Programme and the movies after it in this cycle. */
export const rotation = (channel: Channel, limit: number) =>
  Effect.gen(function* () {
    yield* refresh(channel)

    return yield* effect(listRotation, { channel_id: channel.id, limit })
  })

export type RotationMovie = Effect.Success<ReturnType<typeof rotation>>[number]

export const current = (channel: Channel) => Effect.map(rotation(channel, 1), (movies) => movies[0] ?? null)

/** Moves on from a movie that has finished. Nothing happens when the Channel is already past it. */
export const finish = (channel: Channel, turn: { readonly cycle: number; readonly position: number }) =>
  Effect.gen(function* () {
    yield* refresh(channel)

    yield* retried(
      Effect.gen(function* () {
        const { state, turns, movies } = yield* read(channel)
        const finished = turns.find((each) => each.position === turn.position)

        if (!state || !finished || state.cycle !== turn.cycle || state.position !== turn.position) return

        const next = placeFrom(state, turns, movies, turn.position + 1)

        yield* save(channel, state, next, {
          seed: state.seed,
          alongside: [
            remember.bindParams({
              id: crypto.randomUUID(),
              channel_id: channel.id,
              programme_id: finished.programmeId,
              cycle: turn.cycle,
              position: turn.position,
              now: yield* timestamp,
            }),
          ],
        })
      }),
    )
  })

/** Moves on from a movie that was left during its credits, before the sign-off could play. */
export const finishIfWatched = (channel: Channel) =>
  Effect.gen(function* () {
    const state = yield* effect(readState, { channel_id: channel.id })

    if (state?.finishesAt && state.finishesAt <= (yield* timestamp)) yield* finish(channel, state)
  })

/** Notes that a movie has started, and so when it will count as watched. */
export const start = (
  channel: Channel,
  movie: Pick<RotationMovie, "cycle" | "position">,
  { startedAt, runtimeMinutes }: { readonly startedAt: DateTime.Utc; readonly runtimeMinutes: number | null },
) => {
  const watched = (runtimeMinutes ?? UNKNOWN_RUNTIME_MINUTES) * WATCHED_SHARE

  return effect(startMovie, {
    channel_id: channel.id,
    cycle: movie.cycle,
    position: movie.position,
    finishes_at: DateTime.formatIso(DateTime.add(startedAt, { minutes: watched })),
  })
}

/** Whether the Channel has only just moved on from this movie, so it may still be on screen. */
export const hasJustFinished = (channel: Channel, imdbId: string) =>
  Effect.gen(function* () {
    const [last] = yield* effect(listHistory, { channel_id: channel.id, limit: 1 })
    const since = DateTime.subtractDuration(yield* DateTime.now, REPLAY_WINDOW)

    return last?.imdbId === imdbId && Option.exists(DateTime.make(last.playedAt), DateTime.isGreaterThan(since))
  })

/** Plays every movie again in a new order, starting after the Current Programme. */
export const reset = (channel: Channel) =>
  Effect.gen(function* () {
    yield* refresh(channel)

    yield* retried(
      Effect.gen(function* () {
        const { state, turns, movies } = yield* read(channel)
        const playing = turns.find((turn) => turn.position === state?.position)

        if (!state || !playing) return

        const seed = yield* newSeed

        const others = firstCycle(movies.filter((id) => id !== playing.programmeId), seed).map((turn) => ({
          ...turn,
          position: playing.position + 1 + turn.position,
        }))

        yield* save(channel, state, { ...state, turns: [playing, ...others] }, { seed })
      }),
    )
  })

/** What the Parent sees of a Movie Channel. */
export const overview = (channel: Channel) =>
  Effect.gen(function* () {
    // More than any Household has, so the whole cycle is shown.
    const movies = yield* rotation(channel, 1000)

    return { rotation: movies, recentPlayback: yield* effect(listHistory, { channel_id: channel.id, limit: 10 }) }
  })
