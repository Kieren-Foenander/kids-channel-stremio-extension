import { describe, expect, it } from "vitest"
import { pick, shuffled } from "~/domain/pick"

describe("pick", () => {
  it.each([2, 3, 4, 5, 7, 9])("is spread evenly over %i, also for seeds that only differ at the end", (count) => {
    const tries = 6_000
    const counts = Array.from({ length: count }, () => 0)

    for (let index = 0; index < tries; index += 1) {
      const chosen = pick(`123456:${index}`, count)

      counts[chosen] = (counts[chosen] ?? 0) + 1
    }

    for (const times of counts) expect(Math.abs(times / (tries / count) - 1)).toBeLessThan(0.15)
  })
})

describe("shuffled", () => {
  it("keeps every item, and gives the same order for the same seed", () => {
    const items = ["a", "b", "c", "d", "e"]

    expect(shuffled(items, "one").toSorted()).toEqual(items)
    expect(shuffled(items, "one")).toEqual(shuffled(items, "one"))
  })

  it("can give every order", () => {
    const orders = new Set(Array.from({ length: 2_000 }, (_, seed) => shuffled(["a", "b", "c", "d"], String(seed)).join("")))

    expect(orders.size).toBe(24)
  })
})
