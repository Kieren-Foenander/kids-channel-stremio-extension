import { pick } from "./pick"

/**
 * How a TV Channel picks what plays. Shows alternate at random, and each show's episodes stay in
 * order. Nothing here touches the database: src/server/tv.ts loads the shows and saves the result.
 */

/** The Current Programme and the ones after it. */
export const SCHEDULE_LENGTH = 20

/** How many other programmes play before an Unavailable Episode is tried again. */
const DEFERRED_PLACES = 2

export interface Slot {
  readonly position: number
  readonly programmeId: string
  readonly videoId: string
}

export interface ShowWindow {
  readonly programmeId: string
  /** The show's episodes in order, starting from its Show Progress. */
  readonly videoIds: ReadonlyArray<string>
}

interface FillOptions {
  readonly seed: string
  /** Where the schedule starts when nothing is kept. */
  readonly position: number
  /** Episodes that had no source a moment ago. */
  readonly unavailable: ReadonlySet<string>
}

/**
 * How far into a show's window the given programmes reach. Only the show's next episode moves it on:
 * an old episode still playing after a Parent corrected Show Progress must not undo the correction.
 */
export const episodesPassed = (show: ShowWindow, programmes: ReadonlyArray<Slot>): number => {
  let passed = 0

  for (const programme of programmes) if (programme.videoId === show.videoIds[passed]) passed += 1

  return passed
}

/** Adds programmes after the kept ones until the schedule is full or the shows run out. */
export const fillSchedule = (
  kept: ReadonlyArray<Slot>,
  shows: ReadonlyArray<ShowWindow>,
  { seed, position, unavailable }: FillOptions,
): ReadonlyArray<Slot> => {
  const schedule = [...kept]
  const scheduled = new Set(kept.map((slot) => slot.videoId))
  const start = kept[0]?.position ?? position
  const queues = shows.map((show) => ({ programmeId: show.programmeId, videoIds: show.videoIds.slice(episodesPassed(show, kept)) }))

  while (schedule.length < SCHEDULE_LENGTH) {
    // An episode appears once. A show whose next episode is already listed waits for it to play.
    const ready = queues.filter(({ videoIds: [next] }) => next !== undefined && !scheduled.has(next))

    const available =
      schedule.length < DEFERRED_PLACES ? ready.filter(({ videoIds: [next] }) => next !== undefined && !unavailable.has(next)) : ready

    // With nothing else to play, try an episode without a source again rather than stop the Channel.
    const eligible = available.length > 0 ? available : ready
    const previous = schedule.at(-1)?.programmeId
    const others = eligible.filter((queue) => queue.programmeId !== previous)
    const candidates = others.length > 0 ? others : eligible
    const next = start + schedule.length
    const chosen = candidates[pick(`${seed}:${next}`, candidates.length)]
    const videoId = chosen?.videoIds.shift()

    if (!chosen || videoId === undefined) break

    schedule.push({ position: next, programmeId: chosen.programmeId, videoId })
    scheduled.add(videoId)
  }

  return schedule
}

/**
 * The schedule once the Current Programme turns out to have no source: the next two programmes of
 * other shows play first, then it is tried again. The rest keep their order, because Stremio goes on
 * playing the list it opened. Null when no other show can play.
 */
export const deferCurrent = ([current, ...upcoming]: ReadonlyArray<Slot>): ReadonlyArray<Slot> | null => {
  if (!current || upcoming.every((slot) => slot.programmeId === current.programmeId)) return null

  const own = [current, ...upcoming.filter((slot) => slot.programmeId === current.programmeId)]
  const order: Array<Slot> = []

  const placeOwn = () => {
    if (order.at(-1)?.programmeId !== current.programmeId) order.push(...own.splice(0, 1))
  }

  for (const slot of upcoming) {
    if (slot.programmeId !== current.programmeId) order.push(slot)

    if (order.length === DEFERRED_PLACES || (order.length > DEFERRED_PLACES && slot.programmeId === current.programmeId)) placeOwn()
  }

  if (own[0] === current) placeOwn()

  return order.map((slot, index) => ({ ...slot, position: current.position + 1 + index }))
}
