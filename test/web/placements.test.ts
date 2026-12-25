import { describe, expect, it } from "vitest"
import { placementsWithStarts, startOn, type Starts, withStart } from "~/lib/placements"

const episode = (season: number, number: number) => ({
  id: `tt1:${season}:${number}`,
  season,
  episode: number,
  title: `Episode ${number}`,
  released: "2020-01-01T00:00:00.000Z",
})

const EPISODES = [episode(1, 1), episode(1, 2), episode(2, 1)]

const NONE: Starts = new Map()

describe("where a show starts", () => {
  it("is its first episode until the Parent chooses", () => {
    expect(startOn("a", NONE, EPISODES)).toBe("tt1:1:1")
    expect(startOn("a", withStart(NONE, "a", "tt1:2:1"), EPISODES)).toBe("tt1:2:1")
  })

  it("is not chosen while only a season is, so it does not jump back to the first", () => {
    expect(startOn("a", withStart(NONE, "a", null), EPISODES)).toBeNull()
  })

  it("has to be chosen for a show that lacks a first episode", () => {
    expect(startOn("a", NONE, [episode(2, 1)])).toBeNull()
  })

  it("is chosen for each Channel on its own", () => {
    const starts = withStart(NONE, "a", "tt1:2:1")

    expect(placementsWithStarts(["a", "b"], starts, EPISODES)).toEqual([
      { channelId: "a", startingEpisodeId: "tt1:2:1" },
      { channelId: "b", startingEpisodeId: "tt1:1:1" },
    ])
  })

  it("leaves nothing to save while a Channel has none", () => {
    expect(placementsWithStarts(["a", "b"], withStart(NONE, "b", null), EPISODES)).toBeNull()
    expect(placementsWithStarts([], NONE, EPISODES)).toEqual([])
  })
})
