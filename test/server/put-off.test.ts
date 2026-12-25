import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { pick } from "~/domain/pick"
import { addShow, addSource, approve, type Home, makeServer, type TestServer } from "./harness"

/**
 * Evenings of watching when some episodes have no source. Stremio plays on through the list it opened,
 * whatever becomes of the schedule here in the meantime, so the two drift apart.
 */

let server: TestServer
let home: Home

beforeEach(async () => {
  server = makeServer()
  home = await server.household()
  await home.call("connectTorBox", { token: "a token" })
})

afterEach(() => server[Symbol.asyncDispose]())

const EPISODES = 60

const everyEpisode = (shows: number) =>
  Array.from({ length: shows }, (_, show) => Array.from({ length: EPISODES }, (__, episode) => `tt${show + 1}:1:${episode + 1}`)).flat()

/** The addresses Stremio gets when a child opens the Channel. */
const open = async (): Promise<ReadonlyArray<{ readonly id: string; readonly url: string }>> => {
  const response = await home.ask("meta/series/kids-channels:tv.json")
  const { meta } = JSON.parse(await response.text())

  return meta.videos.map((video: { id: string; streams: ReadonlyArray<{ url: string }> }) => ({ id: video.id, url: video.streams[0]?.url }))
}

/** A second device opens the Channel, and plays nothing. */
const openElsewhere = async () => {
  await open()
}

/** One evening: plays the first of the list one after another, and answers what was served. A second device may do something before each. */
const watch = async (programmes: number, meanwhile: () => Promise<void> = async () => {}) => {
  const served: Array<string> = []

  for (const { id: videoId, url } of (await open()).slice(0, programmes)) {
    await meanwhile()

    const { status } = await home.ask(url)

    expect([200, 302], videoId).toContain(status)

    if (status === 302) served.push(videoId)

    server.wait({ minutes: status === 302 ? 22 : 1 })
  }

  server.wait({ hours: 8 })

  return served
}

/** Episodes that could have played, and that the Channel has gone past without. */
const leftOut = (served: ReadonlyArray<string>, missing: ReadonlySet<string>) => {
  const seen = new Set(served)

  return server.rows("select next_video_id from channel_assignments").flatMap((row) => {
    const [show, , next] = String(row["next_video_id"]).split(":")

    return Array.from({ length: Number(next) - 1 }, (_, index) => `${show}:1:${index + 1}`).filter((id) => !seen.has(id) && !missing.has(id))
  })
}

const addShows = async (shows: number, missing: ReadonlySet<string>) => {
  for (let show = 1; show <= shows; show += 1) {
    addShow(server, `tt${show}`, `Show${show}`, EPISODES)
    await approve(home, "show", `tt${show}`)
  }

  for (const videoId of everyEpisode(shows)) if (!missing.has(videoId)) addSource(server, videoId)
}

describe("episodes without a source", () => {
  it.each([
    [2, 6],
    [3, 6],
    [5, 10],
  ])("never make a Channel of %i shows leave out another", async (shows, programmes) => {
    const missing = new Set(everyEpisode(shows).filter((videoId) => pick(`missing ${videoId}`, 10) === 0))

    await addShows(shows, missing)

    const served: Array<string> = []

    for (let evening = 0; evening < 5; evening += 1) served.push(...(await watch(programmes)))

    expect(leftOut(served, missing)).toEqual([])

    // Then the rest turn up, and the shows that waited for one go on with it.
    for (const videoId of missing) addSource(server, videoId)

    const waited = served.length

    for (let evening = 0; evening < 5; evening += 1) served.push(...(await watch(programmes)))

    expect(leftOut(served, missing)).toEqual([])
    expect(served.length - waited).toBeGreaterThan(programmes * 3)
  }, 30_000)

  it.each([
    ["the only show", 1, ["tt1:1:3"]],
    ["the only show, twice in a row", 1, ["tt1:1:2", "tt1:1:3"]],
    ["every show", 2, ["tt1:1:2", "tt2:1:2"]],
  ])("do not stop a Channel when they are of %s", async (_, shows, ids) => {
    const missing = new Set(ids)

    await addShows(shows, missing)

    const served: Array<string> = []

    for (let evening = 0; evening < 6; evening += 1) {
      const played = await watch(6)

      expect(played.length, `evening ${evening + 1}`).toBeGreaterThan(2)
      served.push(...played)
    }

    expect(leftOut(served, missing)).toEqual([])
  })

  it("leave most of an evening to the other shows", async () => {
    await addShows(3, new Set(["tt1:1:1"]))
    await watch(6)

    const played: Array<string> = []

    for (let evening = 0; evening < 3; evening += 1) played.push(...(await watch(10)))

    expect(played.length).toBeGreaterThanOrEqual(26)
  })

  it("bring their show back among the others when they turn up", async () => {
    await addShows(3, new Set(["tt1:1:1"]))
    await watch(6)
    addSource(server, "tt1:1:1")
    await watch(6)

    const [first, second] = [await watch(10), await watch(10)]

    expect([...first, ...second].filter((videoId) => videoId.startsWith("tt1:")).length).toBeGreaterThan(3)
  })
  it("do not stop a Channel beside a show that has played to its end", async () => {
    addShow(server, "tt9", "Ended", 1)
    addSource(server, "tt9:1:1")
    await approve(home, "show", "tt9")
    await watch(1)
    await addShows(1, new Set(["tt1:1:2"]))
    await watch(6)

    expect((await watch(6)).length).toBeGreaterThan(4)
  })

  it("never give an error to a list from before they turned up on another Channel", async () => {
    const first = await home.channel("tv")
    const second = await home.call("createChannel", { type: "tv", name: "Second" })

    for (const show of ["tt1", "tt2"]) {
      addShow(server, show, show, EPISODES)
      await approve(home, "show", show, [first.id, second.id])
    }

    for (const videoId of everyEpisode(2)) if (videoId !== "tt1:1:2") addSource(server, videoId)

    const list = (await open()).slice(0, 10)

    for (const { url } of list.slice(0, 5)) await home.ask(url)

    // The other Channel plays the episode, so nothing waits for it any more.
    addSource(server, "tt1:1:2")

    for (const videoId of ["tt1:1:1", "tt1:1:2"]) await home.ask(`play/series/${second.id}/${videoId}`)

    for (const { url } of list.slice(5)) {
      expect(url).toContain(first.id)
      expect([200, 302]).toContain((await home.ask(url)).status)
    }
  })
  it("do not stop a Channel when the other show plays its last episode", async () => {
    addShow(server, "tt2", "Short", 1)
    addSource(server, "tt2:1:1")
    await addShows(1, new Set(["tt1:1:1"]))
    await approve(home, "show", "tt2")

    const list = await open()
    const statuses: Array<number> = []

    for (const { url } of list.slice(0, 8)) statuses.push((await home.ask(url)).status)

    expect(statuses.filter((status) => status === 302).length).toBeGreaterThan(5)
  })

  it.each([5, 8, 12])("leave nothing out among %i shows when a second device opens the Channel", async (shows) => {
    const missing = new Set(everyEpisode(shows).filter((videoId) => pick(`missing ${videoId}`, 12) === 0))
    const served: Array<string> = []

    await addShows(shows, missing)

    for (let evening = 0; evening < 5; evening += 1) served.push(...(await watch(10, openElsewhere)))

    expect(leftOut(served, missing)).toEqual([])
    expect(served.length).toBeGreaterThan(25)
  }, 60_000)
})
