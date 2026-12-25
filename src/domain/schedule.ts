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
  /** Episodes that were put off because they had no source. */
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

/**
 * Adds programmes after the kept ones until the schedule is full or the shows run out. Of a show that
 * waits for an episode without a source, only that episode is listed, as long as another show can play:
 * the ones after it would be refused until it has played.
 */
export const fillSchedule = (
  kept: ReadonlyArray<Slot>,
  shows: ReadonlyArray<ShowWindow>,
  { seed, position, unavailable }: FillOptions,
): ReadonlyArray<Slot> => {
  const schedule = [...kept]
  const scheduled = new Set(kept.map((slot) => slot.videoId))
  const start = kept[0]?.position ?? position

  const queues = shows.map((show) => ({
    programmeId: show.programmeId,
    putOff: show.videoIds.slice(0, 1).find((videoId) => unavailable.has(videoId)),
    videoIds: show.videoIds.slice(episodesPassed(show, kept)),
  }))

  while (schedule.length < SCHEDULE_LENGTH) {
    // An episode appears once. A show whose next episode is already listed waits for it to play.
    const ready = queues.filter(({ videoIds: [next] }) => next !== undefined && !scheduled.has(next))

    const open = ready.filter(
      ({ putOff, videoIds: [next] }) => putOff === undefined || (next === putOff && schedule.length >= DEFERRED_PLACES),
    )

    // With nothing else to play, a show goes on past its episode rather than stop the Channel.
    const eligible = open.length > 0 ? open : ready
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

/** Puts a show's episode back after two programmes of other shows. The show's later ones wait for it. */
const putBack = (episode: Slot, upcoming: ReadonlyArray<Slot>): ReadonlyArray<Slot> =>
  upcoming.filter((slot) => slot.programmeId !== episode.programmeId).toSpliced(DEFERRED_PLACES, 0, episode)

const numbered = (slots: ReadonlyArray<Slot>, start: number) => slots.map((slot, index) => ({ ...slot, position: start + index }))

/**
 * The schedule once the Current Programme turns out to have no source: the next two programmes of
 * other shows play first, then it is tried again. The rest keep their order, because Stremio goes on
 * playing the list it opened. Null when no other show can play.
 */
export const deferCurrent = ([current, ...upcoming]: ReadonlyArray<Slot>): ReadonlyArray<Slot> | null =>
  !current || upcoming.every((slot) => slot.programmeId === current.programmeId)
    ? null
    : numbered(putBack(current, upcoming), current.position + 1)

interface Moved {
  /** What was passed on the way and counts as watched. */
  readonly watched: ReadonlyArray<Slot>
  readonly slots: ReadonlyArray<Slot>
}

/**
 * Moves to the programme at a place in the schedule. What comes before it counts as watched, except
 * for a show whose next episode was put off: Stremio's own list does not have that one any more, so
 * nobody chose to pass it.
 */
export const moveTo = (schedule: ReadonlyArray<Slot>, index: number, putOff: ReadonlySet<string>): Moved => {
  const passed = schedule.slice(0, index)
  const [target, ...later] = schedule.slice(index)

  if (!target) return { watched: [], slots: schedule }

  // The put-off episode can play after all. It goes first, and what it overtakes comes after it.
  if (putOff.has(target.programmeId)) {
    const [current, ...overtaken] = passed
    const isWatched = current !== undefined && !putOff.has(current.programmeId)
    const waiting = isWatched ? overtaken : passed

    return { watched: isWatched ? [current] : [], slots: numbered([target, ...waiting, ...later], (current ?? target).position + 1) }
  }

  const waiting = new Map(passed.filter((slot) => putOff.has(slot.programmeId)).toReversed().map((slot) => [slot.programmeId, slot]))
  const slots = [...waiting.values()].reduce<ReadonlyArray<Slot>>((upcoming, episode) => putBack(episode, upcoming), [target, ...later])

  return { watched: passed.filter((slot) => !putOff.has(slot.programmeId)), slots: numbered(slots, target.position) }
}

/**
 * Whether a show is missing from the first half of the schedule though it can play. That is left over
 * from waiting for an episode that has played since.
 */
export const isLopsided = (schedule: ReadonlyArray<Slot>, shows: ReadonlyArray<ShowWindow>): boolean => {
  const soon = new Set(schedule.slice(0, SCHEDULE_LENGTH / 2).map((slot) => slot.programmeId))

  return shows.some((show) => show.videoIds.length > 0 && !soon.has(show.programmeId))
}
