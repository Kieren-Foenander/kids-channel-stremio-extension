import { describe, expect, it } from "vitest"
import { firstCycle, nextCycle, type Turn } from "~/domain/rotation"

const library = (size: number) => Array.from({ length: size }, (_, index) => `movie ${index + 1}`)

/** What plays over many cycles. */
const playedFrom = (movies: ReadonlyArray<string>, cycles: number, seed: string) => {
  const played: Array<string> = []
  let cycle: ReadonlyArray<Turn> = firstCycle(movies, seed)

  for (let count = 0; count < cycles; count += 1) {
    expect(cycle.map((turn) => turn.programmeId).toSorted()).toEqual(movies.toSorted())
    played.push(...cycle.map((turn) => turn.programmeId))
    cycle = nextCycle(movies, cycle, `${seed}:${count}`)
  }

  return played
}

const fewestBetween = (played: ReadonlyArray<string>) =>
  Math.min(
    ...played.flatMap((movie, index) => {
      const last = played.lastIndexOf(movie, index - 1)

      return index === 0 || last === -1 ? [] : [index - last - 1]
    }),
  )

describe("the next cycle", () => {
  it.each([
    [2, 1],
    [4, 3],
    [5, 4],
    [6, 4],
    [8, 4],
    [20, 10],
  ])("of %i movies leaves at least %i others before one comes back", (size, others) => {
    for (const seed of ["a", "b", "c", "d", "e"]) expect(fewestBetween(playedFrom(library(size), 40, seed))).toBeGreaterThanOrEqual(others)
  })

  it("is not the same each time", () => {
    const played = playedFrom(library(8), 20, "seed")
    const orders = new Set(Array.from({ length: 20 }, (_, cycle) => played.slice(cycle * 8, cycle * 8 + 8).join()))

    expect(orders.size).toBeGreaterThan(15)
  })

  it("takes in a movie that was not in the last one", () => {
    expect(nextCycle(["a", "b", "c"], [{ position: 0, programmeId: "a" }, { position: 1, programmeId: "gone" }], "seed")).toHaveLength(3)
  })
})
