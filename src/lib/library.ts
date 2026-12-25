import type { ProgrammeType } from "~/domain/content"
import type { Assignment, Programme } from "./queries"

/** How the Approved Library page reads and narrows what is in it. */

export const LIBRARY_STATES = ["all", "current", "paused", "finished"] as const

export type LibraryState = (typeof LIBRARY_STATES)[number]

/** A show with no next episode has played them all. A movie never has one. */
export const isFinished = (programme: Pick<Programme, "type">, assignment: Pick<Assignment, "nextVideoId">) =>
  programme.type === "show" && assignment.nextVideoId === null

const isIn = (state: LibraryState, programme: Programme) => {
  if (state === "all") return true

  return programme.assignments.some((assignment) => {
    if (state === "current") return assignment.isCurrent

    return state === "paused" ? assignment.isPaused : isFinished(programme, assignment)
  })
}

interface Filters {
  readonly type: ProgrammeType
  readonly search: string
  readonly state: LibraryState
}

export const matching = (programmes: ReadonlyArray<Programme>, { type, search, state }: Filters) => {
  const wanted = search.trim().toLocaleLowerCase()

  return programmes.filter(
    (programme) => programme.type === type && programme.title.toLocaleLowerCase().includes(wanted) && isIn(state, programme),
  )
}

export const countsByType = (programmes: ReadonlyArray<{ readonly type: ProgrammeType }>) => {
  const shows = programmes.filter((programme) => programme.type === "show").length

  return { show: shows, movie: programmes.length - shows }
}
