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
const open = async () => {
  const { schedule } = await home.call("getTvChannel", { channelId: (await home.channel("tv")).id })
  const channel = await home.channel("tv")

  return schedule.map(({ videoId }) => ({ videoId, path: `play/series/${channel.id}/${videoId}` }))
}

/** Plays the first of the list one after another, and answers what was served. */
const watch = async (programmes: number) => {
  const served: Array<string> = []

  for (const { videoId, path } of (await open()).slice(0, programmes)) {
    const { status } = await home.ask(path)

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

describe("episodes without a source", () => {
  it.each([
    [2, 6],
    [3, 6],
    [5, 10],
  ])("never make a Channel of %i shows leave out another", async (shows, programmes) => {
    const missing = new Set(everyEpisode(shows).filter((videoId) => pick(`missing ${videoId}`, 10) === 0))

    for (let show = 1; show <= shows; show += 1) {
      addShow(server, `tt${show}`, `Show${show}`, EPISODES)
      await approve(home, "show", `tt${show}`)
    }

    for (const videoId of everyEpisode(shows)) if (!missing.has(videoId)) addSource(server, videoId)

    const served: Array<string> = []

    for (let evening = 0; evening < 5; evening += 1) served.push(...(await watch(programmes)))

    expect(leftOut(served, missing)).toEqual([])

    // Then the rest turn up, and the shows that waited for one go on with it.
    for (const videoId of missing) addSource(server, videoId)

    const waited = served.length

    for (let evening = 0; evening < 5; evening += 1) served.push(...(await watch(programmes)))

    expect(leftOut(served, new Set())).toEqual([])
    expect(served.length - waited).toBeGreaterThan(programmes * 3)
  }, 30_000)
})
