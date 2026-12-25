import { describe, expect, it } from "vitest"
import type { ProgrammeType } from "~/domain/content"
import { countsByType, isFinished, matching } from "~/lib/library"
import type { Assignment, Programme } from "~/lib/queries"

const assignment = (changes: Partial<Assignment>): Assignment => ({
  programmeId: "programme",
  channelId: "channel",
  channelName: "TV Channel",
  isPaused: false,
  isCurrent: false,
  nextVideoId: "tt1:1:1",
  season: 1,
  episode: 1,
  episodeTitle: "One",
  ...changes,
})

const programme = (type: ProgrammeType, title: string, ...assignments: ReadonlyArray<Partial<Assignment>>): Programme => ({
  id: title,
  imdbId: "tt1",
  type,
  title,
  poster: null,
  releaseInfo: null,
  imdbRating: null,
  genres: null,
  assignments: assignments.map(assignment),
})

const LIBRARY = [
  programme("show", "Playing", { isCurrent: true }),
  programme("show", "Paused", {}, { isPaused: true }),
  programme("show", "Finished", { nextVideoId: null }),
  programme("movie", "A Movie", { nextVideoId: null }),
]

const titles = (filters: Partial<Parameters<typeof matching>[1]>) =>
  matching(LIBRARY, { type: "show", search: "", state: "all", ...filters }).map(({ title }) => title)

describe("the Approved Library", () => {
  it("narrows by type, title and state", () => {
    expect(titles({})).toEqual(["Playing", "Paused", "Finished"])
    expect(titles({ type: "movie" })).toEqual(["A Movie"])
    expect(titles({ search: " PLAY " })).toEqual(["Playing"])
    expect(titles({ state: "current" })).toEqual(["Playing"])
    expect(titles({ state: "paused" })).toEqual(["Paused"])
    expect(titles({ state: "finished" })).toEqual(["Finished"])
  })

  it("never calls a movie finished", () => {
    expect(isFinished({ type: "show" }, { nextVideoId: null })).toBe(true)
    expect(isFinished({ type: "movie" }, { nextVideoId: null })).toBe(false)
  })

  it("counts shows and movies", () => {
    expect(countsByType(LIBRARY)).toEqual({ show: 3, movie: 1 })
  })
})
