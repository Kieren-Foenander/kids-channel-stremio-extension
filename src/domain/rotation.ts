import { pick, shuffled } from "./pick"

/**
 * How a Movie Channel orders its movies: each cycle plays every movie once, in a random order.
 * Nothing here touches the database: src/server/movies.ts loads the movies and saves the result.
 */

export interface Turn {
  readonly position: number
  readonly programmeId: string
}

/** The order of the Channel's first cycle. */
export const firstCycle = (programmeIds: ReadonlyArray<string>, seed: string): ReadonlyArray<Turn> =>
  shuffled(programmeIds, `${seed}:0`).map((programmeId, position) => ({ position, programmeId }))

/**
 * The order of the cycle after one that has finished. The half of the library played most recently
 * goes last, so a movie from the end of one cycle cannot come straight back at the start of the next.
 */
export const nextCycle = (
  programmeIds: ReadonlyArray<string>,
  finished: ReadonlyArray<Turn>,
  seed: string,
): ReadonlyArray<Turn> => {
  const played = finished.toSorted((left, right) => right.position - left.position).slice(0, Math.floor(programmeIds.length / 2))
  const recent = new Set(played.map((turn) => turn.programmeId))

  return [
    ...shuffled(programmeIds.filter((id) => !recent.has(id)), seed),
    ...shuffled(programmeIds.filter((id) => recent.has(id)), seed),
  ].map((programmeId, position) => ({ position, programmeId }))
}

/**
 * Gives each newly assigned movie a random turn that has not come up yet, and moves the movie that
 * had it to the end. Adding to the end instead would play a library in the order it was approved.
 * The Current Programme and the turns before it stay put, because the sign-off's address names its turn.
 */
export const withNewMovies = (
  rotation: ReadonlyArray<Turn>,
  added: ReadonlyArray<string>,
  { seed, current }: { readonly seed: string; readonly current: number },
): ReadonlyArray<Turn> => {
  const turns = new Map(rotation.map((turn) => [turn.position, turn.programmeId]))
  const open = [...turns.keys()].filter((position) => position > current).toSorted((left, right) => left - right)
  let end = Math.max(current, ...turns.keys())

  for (const programmeId of added) {
    end += 1
    open.push(end)

    const position = open[pick(`${seed}:${end}`, open.length)] ?? end
    const displaced = turns.get(position)

    if (displaced !== undefined) turns.set(end, displaced)
    turns.set(position, programmeId)
  }

  return [...turns].map(([position, programmeId]) => ({ position, programmeId }))
}
