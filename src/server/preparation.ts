import { Clock, DateTime, Effect, Option } from "effect"
import { effect } from "reylo/effect"
import { atomically, isRefusedBy } from "./atomically"
import * as Channels from "./channels"
import { timestamp } from "./households"
import { PreparationWorkflow } from "./services"
import addRun from "./sql/preparation/add.sql"
import addItems from "./sql/preparation/add_items.sql"
import findActive from "./sql/preparation/active.sql"
import beginRun from "./sql/preparation/begin.sql"
import countReady from "./sql/preparation/count_ready.sql"
import listDue from "./sql/preparation/due.sql"
import endRun from "./sql/preparation/end.sql"
import endItems from "./sql/preparation/end_items.sql"
import findRun from "./sql/preparation/find.sql"
import listHouseholds from "./sql/preparation/households_to_warm.sql"
import listItems from "./sql/preparation/items.sql"
import findLatest from "./sql/preparation/latest.sql"
import readNextAttempt from "./sql/preparation/next_attempt.sql"
import recordAttempt from "./sql/preparation/record.sql"
import * as Streams from "./streams"
import type { Outcome, Reason } from "./streams"
import * as TorBoxAccount from "./torbox-account"
import * as Tv from "./tv"

/**
 * Preparation Runs: finding streams for the next programmes of a Household's TV Channels before
 * anyone asks for them. A run lists the programmes once and tries each until it is ready or the run's
 * time is up. src/server/preparation-workflow.ts goes through a run in rounds.
 */

/** Programmes prepared on each Channel. */
const AHEAD = 5

const RUN_HOURS = 8

/** Programmes tried in one step of the Workflow, so a step stays well within its limits. */
const TRIED_AT_ONCE = 5

export type ItemStatus = "queued" | "trying" | "downloading" | "ready" | "unavailable" | "cancelled"

/** The next programmes of every TV Channel: all the first ones, then all the second ones, and so on. */
const upcoming = (householdId: string) =>
  Effect.gen(function* () {
    const channels = (yield* Channels.list(householdId)).filter((channel) => channel.type === "tv")

    const schedules = yield* Effect.forEach(channels, (channel) =>
      Effect.map(Tv.schedule(channel, AHEAD), (programmes) => programmes.map((programme) => ({ ...programme, channelId: channel.id }))),
    )

    return Array.from({ length: AHEAD }, (_, place) => schedules.flatMap((schedule) => schedule.slice(place, place + 1))).flat()
  })

const end = (runId: string, status: "completed" | "cancelled" | "failed", message: string) =>
  Effect.gen(function* () {
    const now = yield* timestamp

    yield* atomically([
      endItems.bindParams({ run_id: runId, status: status === "cancelled" ? "cancelled" : "unavailable", message, now }),
      endRun.bindParams({ id: runId, status, reason: status === "failed" ? message : null, now }),
    ])
  })

const cancel = (runId: string, message: string) =>
  Effect.gen(function* () {
    const workflow = yield* PreparationWorkflow

    yield* end(runId, "cancelled", message)
    yield* workflow.stop(runId)
  })

/** Stops the Household's run, if there is one. */
export const stop = (householdId: string, message: string) =>
  Effect.gen(function* () {
    const active = yield* effect(findActive, { household_id: householdId })

    if (active) yield* cancel(active.id, message)
  })

/** Makes sure the next programmes are prepared or being prepared. */
export const ensure = (householdId: string) =>
  Effect.gen(function* () {
    if ((yield* TorBoxAccount.status(householdId)).connectedAt === null) return

    const programmes = yield* upcoming(householdId)
    const videoIds = [...new Set(programmes.map((programme) => programme.videoId))]
    const now = yield* DateTime.now
    const at = DateTime.formatIso(now)
    const active = yield* effect(findActive, { household_id: householdId })

    if (active) {
      const items = yield* effect(listItems, { run_id: active.id })

      const isSame =
        items.length === programmes.length &&
        items.every((item, index) => item.videoId === programmes[index]?.videoId && item.channelId === programmes[index]?.channelId)

      if (isSame && active.deadlineAt > at) return

      yield* cancel(active.id, "Replaced by the latest Channel Schedule")
    }

    const { ready } = yield* effect(countReady, { household_id: householdId, video_ids: videoIds, now: at })

    if (ready === videoIds.length) return

    const id = crypto.randomUUID()

    const isAdded = yield* atomically([
      addRun.bindParams({
        id,
        household_id: householdId,
        count: programmes.length,
        deadline_at: DateTime.formatIso(DateTime.add(now, { hours: RUN_HOURS })),
        now: at,
      }),
      addItems.bindParams({
        run_id: id,
        now: at,
        items: programmes.map((programme, sequence) => ({
          channel_id: programme.channelId,
          position: programme.position,
          sequence,
          programme_id: programme.programmeId,
          video_id: programme.videoId,
          show_title: programme.title,
          season: programme.season,
          episode: programme.episode,
          episode_title: programme.episodeTitle,
        })),
      }),
    ]).pipe(
      Effect.as(true),
      // Two requests at once: the other one's run does the same work.
      Effect.catchIf(isRefusedBy("tv_preparation_runs.household_id"), () => Effect.succeed(false)),
    )

    if (!isAdded) return

    const workflow = yield* PreparationWorkflow

    yield* workflow
      .start({ runId: id, householdId })
      .pipe(Effect.tapError(() => end(id, "failed", "Preparation could not be started.")))
  })

/** Starts again with another TorBox account. */
export const restart = (householdId: string) =>
  Effect.andThen(stop(householdId, "Restarted after the TorBox connection changed"), ensure(householdId))

/** Every fifteen minutes: Households whose next programmes went stale, or whose run was lost. */
export const ensureAll = Effect.gen(function* () {
  const households = yield* effect(listHouseholds, { now: yield* timestamp })

  yield* Effect.forEach(
    households,
    ({ id }) => Effect.catchCause(ensure(id), (cause) => Effect.logError("Preparing a Household failed", id, cause)),
    { discard: true },
  )
})

/** The latest run, as one of the Household's Channels sees it. */
export const forChannel = (householdId: string, channelId: string) =>
  Effect.gen(function* () {
    const run = yield* effect(findLatest, { household_id: householdId })

    if (!run) return null

    const items = (yield* effect(listItems, { run_id: run.id })).filter((item) => item.channelId === channelId)

    return { isActive: run.completedAt === null && run.deadlineAt > (yield* timestamp), items }
  })

// ---------------------------------------------------------------- doing a run

const MESSAGES: Record<Reason, string> = {
  "no-sources": "No matching sources were found. Searching again next round.",
  "sources-exhausted": "Every known source has been tried. Searching again next round.",
  "wrong-files": "A source did not contain this episode. The next round tries another.",
  "slow-files": "A source took too long to list its files. The next round tries another.",
  "source-rejected": "TorBox rejected a source. The next round tries another.",
  "no-answer": "A service did not answer. Trying again next round.",
  "out-of-time": "The search was cut short. Trying again next round.",
  "account-refused": "TorBox refused this Household's token. Connect TorBox again in Settings.",
  "account-full": "This TorBox account is at its limit. Trying again later.",
}

const messageFor = (outcome: Outcome): string => {
  if (outcome.status === "ready") return "Ready to play."

  if (outcome.status === "unavailable") return MESSAGES[outcome.reason]

  return outcome.stream.filename === "" ? "TorBox is finding the episode's file." : "TorBox is downloading this episode."
}

const isAboutAccount = (outcome: Outcome) =>
  outcome.status === "unavailable" && (outcome.reason === "account-refused" || outcome.reason === "account-full")

/** Soon for a download under way, and less and less often for an episode nobody seems to have. */
const minutesUntilNext = (outcome: Outcome, attempts: number): number => {
  if (isAboutAccount(outcome)) return 30

  if (outcome.status === "downloading" || attempts <= 3) return 5

  return attempts <= 7 ? 15 : 30
}

export interface RoundState {
  readonly isDone: boolean
  /** How long until a programme is worth trying again. */
  readonly waitMs: number
}

const DONE: RoundState = { isDone: true, waitMs: 0 }

/** Tries the programmes that are due, and says when to come back. */
export const attemptDue = ({ runId, householdId }: { readonly runId: string; readonly householdId: string }) =>
  Effect.gen(function* () {
    const run = yield* effect(findRun, { id: runId })

    if (!run || (run.status !== "queued" && run.status !== "running")) return DONE

    const startedAt = yield* DateTime.now
    const now = DateTime.formatIso(startedAt)

    if (run.deadlineAt <= now) {
      yield* end(runId, "completed", "The preparation window ended.")

      return DONE
    }

    const token = yield* TorBoxAccount.token(householdId)

    if (Option.isNone(token)) {
      yield* end(runId, "failed", "TorBox is not connected.")

      return DONE
    }

    yield* effect(beginRun, { id: runId, now })

    for (const item of yield* effect(listDue, { run_id: runId, now, limit: TRIED_AT_ONCE })) {
      const outcome = yield* Streams.select(
        { householdId, type: "series", videoId: item.videoId },
        { token: token.value, readyWithinMs: 1_000 },
      )

      // Counted from the start of the round, so programmes tried together come due together.
      const nextAttemptAt = DateTime.add(startedAt, { minutes: minutesUntilNext(outcome, item.attempts + 1) })

      yield* effect(recordAttempt, {
        run_id: runId,
        channel_id: item.channelId,
        position: item.position,
        status: outcome.status === "unavailable" ? "trying" : outcome.status,
        message: messageFor(outcome),
        next_attempt_at: outcome.status === "ready" ? null : DateTime.formatIso(nextAttemptAt),
        now: yield* timestamp,
      })
    }

    const { nextAttemptAt } = yield* effect(readNextAttempt, { run_id: runId })

    if (nextAttemptAt === null) {
      yield* end(runId, "completed", "")

      return DONE
    }

    const wakeAt = Math.min(Date.parse(nextAttemptAt), Date.parse(run.deadlineAt))

    return { isDone: false, waitMs: Math.max(0, wakeAt - (yield* Clock.currentTimeMillis)) } satisfies RoundState
  })

export const fail = (runId: string) => end(runId, "failed", "Preparation stopped unexpectedly.")
