import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Tv from "~/server/tv"
import { addShow, approve, type Home, makeServer, type TestServer } from "./harness"

let server: TestServer
let home: Home

beforeEach(async () => {
  server = makeServer()
  home = await server.household()
  addShow(server, "tt1", "Alpha", 30)
  addShow(server, "tt2", "Beta", 30)
})

afterEach(() => server[Symbol.asyncDispose]())

const videoIds = async () => {
  const { schedule } = await home.call("getTvChannel", { channelId: (await home.channel("tv")).id })

  return schedule.map((programme) => programme.videoId)
}

const nextOf = async (programmeId: string) => (await home.call("getProgramme", { programmeId })).assignments[0]?.nextVideoId

const expectNoGaps = async () => {
  const { schedule } = await home.call("getTvChannel", { channelId: (await home.channel("tv")).id })
  const start = schedule[0]?.position ?? 0

  expect(schedule.map((programme) => programme.position)).toEqual(schedule.map((_, index) => start + index))
  expect(new Set(schedule.map((programme) => programme.videoId)).size).toBe(schedule.length)
}

describe("the schedule", () => {
  it("is empty without shows, and stays so", async () => {
    expect(await videoIds()).toEqual([])
    expect(server.rows("select * from channel_state")).toEqual([])
  })

  it("alternates between shows and keeps each show's episodes in order", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    const ids = await videoIds()

    expect(ids).toHaveLength(20)

    for (const show of ["tt1", "tt2"]) {
      const own = ids.filter((id) => id.startsWith(`${show}:`))

      expect(own).toEqual(own.map((_, index) => `${show}:1:${index + 1}`))
    }

    // The first is what was playing before the second show came. After it they take turns.
    expect(ids.slice(1).every((id, index) => id.split(":")[0] !== ids[index]?.split(":")[0])).toBe(true)
  })

  it("starts a show from the chosen episode", async () => {
    const { id } = await home.channel("tv")

    await home.call("approve", { type: "show", imdbId: "tt1", placements: [{ channelId: id, startingEpisodeId: "tt1:1:5" }] })

    expect((await videoIds())[0]).toBe("tt1:1:5")
  })

  it("does not change by being read", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    const before = await videoIds()
    const stored = server.rows("select * from channel_state")

    server.wait({ hours: 48 })

    expect(await videoIds()).toEqual(before)
    expect(server.rows("select * from channel_state")).toEqual(stored)
  })

  it("ends when every episode has played", async () => {
    addShow(server, "tt3", "Short", 2)
    const programmeId = await approve(home, "show", "tt3")
    const channel = await home.channel("tv")

    await server.run(Tv.advanceTo(channel, "tt3:1:2"))
    expect(await videoIds()).toEqual(["tt3:1:2"])
    expect(await nextOf(programmeId)).toBe("tt3:1:2")
  })
})

describe("advancing", () => {
  it("moves each show past what was skipped, and tops the schedule up", async () => {
    const alpha = await approve(home, "show", "tt1")
    const beta = await approve(home, "show", "tt2")
    const before = await videoIds()

    await server.run(Tv.advanceTo(await home.channel("tv"), before[4] ?? ""))

    const after = await videoIds()

    expect(after).toHaveLength(20)
    expect(after.slice(0, 16)).toEqual(before.slice(4))

    const passed = (show: string) => before.slice(0, 4).filter((id) => id.startsWith(show)).length

    expect(await nextOf(alpha)).toBe(`tt1:1:${passed("tt1:") + 1}`)
    expect(await nextOf(beta)).toBe(`tt2:1:${passed("tt2:") + 1}`)
    await expectNoGaps()
  })

  it("happens once when Stremio asks several times at once", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    const [, second = "", third = ""] = await videoIds()
    const channel = await home.channel("tv")

    await Promise.all([second, second, second, third, third].map((id) => server.run(Tv.advanceTo(channel, id))))

    expect((await videoIds())[0]).toBe(third)
    await expectNoGaps()
  })

  it("can be undone, and then done again", async () => {
    const alpha = await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    const before = await videoIds()
    const channel = await home.channel("tv")
    const progress = await nextOf(alpha)

    await server.run(Tv.advanceTo(channel, before[1] ?? ""))
    await home.call("undoTv", { channelId: channel.id })

    expect((await videoIds())[0]).toBe(before[0])
    expect(await nextOf(alpha)).toBe(progress)
    expect((await home.call("getTvChannel", { channelId: channel.id })).canUndo).toBe(false)

    const again = await videoIds()

    await server.run(Tv.advanceTo(channel, again[1] ?? ""))
    expect((await videoIds())[0]).toBe(again[1])
    await expectNoGaps()
  })

  it("leaves no episode out when it is undone while the next one starts", async () => {
    const programmes = [await approve(home, "show", "tt1"), await approve(home, "show", "tt2")]
    const channel = await home.channel("tv")

    for (let round = 0; round < 10; round += 1) {
      const [, second = "", third = ""] = await videoIds()

      await server.run(Tv.advanceTo(channel, second))
      await Promise.allSettled([server.run(Tv.advanceTo(channel, third)), server.run(Tv.undo(channel))])
      await expectNoGaps()

      const ids = await videoIds()

      for (const id of programmes) {
        const next = await nextOf(id)
        const show = next?.split(":")[0] ?? ""

        expect(ids.find((videoId) => videoId.startsWith(`${show}:`))).toBe(next)
      }
    }
  })

  it("refuses to undo when nothing has been advanced", async () => {
    await approve(home, "show", "tt1")

    expect(await home.refusal("undoTv", { channelId: (await home.channel("tv")).id })).toBe("An advance to undo was not found.")
  })
})

describe("an episode without a source", () => {
  it("comes back after two others", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    const before = await videoIds()

    await server.run(Tv.defer(await home.channel("tv"), before[0] ?? ""))

    const after = await videoIds()

    expect(after[0]).toBe(before[1])
    expect(after.indexOf(before[0] ?? "")).toBe(2)
    await expectNoGaps()
  })

  it("stays when no other show can play", async () => {
    await approve(home, "show", "tt1")

    const before = await videoIds()

    await server.run(Tv.defer(await home.channel("tv"), before[0] ?? ""))

    expect(await videoIds()).toEqual(before)
  })

  it("does not leave the Channel without programmes when the other show is removed", async () => {
    await approve(home, "show", "tt1")
    const beta = await approve(home, "show", "tt2")
    const [first = ""] = await videoIds()

    await server.run(Tv.defer(await home.channel("tv"), first))
    await home.call("removeProgramme", { programmeId: beta })

    expect((await videoIds()).length).toBeGreaterThan(0)
  })
})

describe("a Parent's changes", () => {
  it("correct Show Progress without interrupting what plays or skipping episodes", async () => {
    const alpha = await approve(home, "show", "tt1")
    const channel = await home.channel("tv")

    await server.run(Tv.advanceTo(channel, "tt1:1:3"))
    await home.call("setShowProgress", { channelId: channel.id, programmeId: alpha, videoId: "tt1:1:1" })

    // The third is not listed twice, so the list goes on after it once it has played.
    expect(await videoIds()).toEqual(["tt1:1:3", "tt1:1:1", "tt1:1:2"])

    await server.run(Tv.advanceTo(channel, "tt1:1:1"))
    expect((await videoIds()).slice(0, 4)).toEqual(["tt1:1:1", "tt1:1:2", "tt1:1:3", "tt1:1:4"])
    expect(await nextOf(alpha)).toBe("tt1:1:1")
  })

  it("refuse an episode of another show", async () => {
    const alpha = await approve(home, "show", "tt1")

    expect(await home.refusal("setShowProgress", { channelId: (await home.channel("tv")).id, programmeId: alpha, videoId: "tt2:1:1" })).toBe(
      "Choose an episode of this show that is out.",
    )
  })

  it("pause a show and bring it back where it was", async () => {
    const alpha = await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")
    const channel = await home.channel("tv")
    const paused = { channelId: channel.id, programmeId: alpha }

    await home.call("setPaused", { ...paused, isPaused: true })
    expect((await videoIds()).some((id) => id.startsWith("tt1:"))).toBe(false)

    await home.call("setPaused", { ...paused, isPaused: false })
    expect((await videoIds()).find((id) => id.startsWith("tt1:"))).toBe("tt1:1:1")
  })

  it("choose the upcoming programmes again and leave the current one", async () => {
    addShow(server, "tt3", "Gamma", 30)

    for (const show of ["tt1", "tt2", "tt3"]) await approve(home, "show", show)

    const before = await videoIds()

    await home.call("regenerateTv", { channelId: (await home.channel("tv")).id })

    const after = await videoIds()

    expect(after[0]).toBe(before[0])
    expect(after).not.toEqual(before)
    await expectNoGaps()
  })
})
