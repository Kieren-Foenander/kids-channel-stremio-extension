import { describe, expect, it } from "vitest"
import { deferCurrent, episodesPassed, fillSchedule, moveTo, type ShowWindow, type Slot } from "~/domain/schedule"

const show = (programmeId: string, episodes = 40): ShowWindow => ({
  programmeId,
  videoIds: Array.from({ length: episodes }, (_, index) => `${programmeId}${index + 1}`),
})

const slots = (...videoIds: ReadonlyArray<string>): ReadonlyArray<Slot> =>
  videoIds.map((videoId, position) => ({ position, programmeId: videoId.slice(0, 1), videoId }))

const videoIds = (schedule: ReadonlyArray<Slot> | null) => schedule?.map((slot) => slot.videoId)

const options = { seed: "seed", position: 0, unavailable: new Set<string>() }

describe("filling a schedule", () => {
  it("gives three shows a fair share", () => {
    const counts = { a: 0, b: 0, c: 0 }

    for (let seed = 0; seed < 300; seed += 1) {
      for (const slot of fillSchedule([], [show("a"), show("b"), show("c")], { ...options, seed: String(seed) })) {
        if (slot.programmeId === "a" || slot.programmeId === "b" || slot.programmeId === "c") counts[slot.programmeId] += 1
      }
    }

    for (const times of Object.values(counts)) expect(times).toBeGreaterThan(1_800)
  })

  it("starts with an episode that has a source, and still plays the other one", () => {
    const schedule = fillSchedule([], [show("a"), show("b")], { ...options, unavailable: new Set(["a1"]) })

    expect(schedule[0]?.videoId).toBe("b1")
    expect(videoIds(schedule)).toContain("a1")
  })

  it("tries an episode without a source rather than play nothing", () => {
    expect(fillSchedule([], [show("a")], { ...options, unavailable: new Set(["a1"]) })[0]?.videoId).toBe("a1")
  })

  it("ends with the shows", () => {
    expect(videoIds(fillSchedule([], [show("a", 2)], options))).toEqual(["a1", "a2"])
  })
})

describe("counting what a show has played", () => {
  it("only follows on from the show's next episode", () => {
    expect(episodesPassed(show("a"), slots("a1", "b1", "a2"))).toBe(2)
    expect(episodesPassed(show("a"), slots("a3", "b1"))).toBe(0)
  })
})

describe("putting off the current programme", () => {
  it("tries it again after two others, and keeps the order of each show", () => {
    // The third episode would play straight after the second, so it waits for the schedule to be filled again.
    expect(videoIds(deferCurrent(slots("a1", "b1", "a2", "b2", "a3", "b3", "b4")))).toEqual(["b1", "b2", "a1", "b3", "b4"])
    expect(videoIds(deferCurrent(slots("a1", "b1", "b2", "a2", "b3", "a3")))).toEqual(["b1", "b2", "a1", "b3", "a2"])
  })

  it("keeps the positions one after another", () => {
    const deferred = deferCurrent(slots("a1", "b1", "a2", "b2").map((slot) => ({ ...slot, position: slot.position + 7 })))

    expect(deferred?.map((slot) => slot.position)).toEqual([8, 9, 10])
  })

  it("does nothing without another show", () => {
    expect(deferCurrent(slots("a1", "a2"))).toBeNull()
  })
})

describe("moving to a programme", () => {
  const move = (index: number, putOff: ReadonlyArray<string>, ...ids: ReadonlyArray<string>) => {
    const { watched, slots: next } = moveTo(slots(...ids), index, new Set(putOff))

    expect(next.map((slot) => slot.position)).toEqual(next.map((_, place) => (next[0]?.position ?? 0) + place))

    return [videoIds(watched), videoIds(next)]
  }

  it("counts what it passes as watched", () => {
    expect(move(2, [], "a1", "b1", "a2", "b2")).toEqual([["a1", "b1"], ["a2", "b2"]])
  })

  it("does not count an episode that was put off, and brings it back", () => {
    expect(move(2, ["a"], "b1", "a1", "b2", "a2", "b3", "c1")).toEqual([["b1"], ["b2", "b3", "a1", "c1"]])
  })

  it("counts nothing it overtakes when one that was put off can play after all", () => {
    expect(move(2, ["a"], "b1", "b2", "a1", "b3")).toEqual([["b1"], ["a1", "b2", "b3"]])
  })
})
