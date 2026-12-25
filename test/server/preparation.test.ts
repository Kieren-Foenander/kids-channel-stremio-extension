import { Cause, Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Preparation from "~/server/preparation"
import { PreparationWorkflow } from "~/server/services"
import * as Tv from "~/server/tv"
import * as Upkeep from "~/server/upkeep"
import { addShow, addSource, approve, type Home, makeServer, type TestServer } from "./harness"

let server: TestServer
let home: Home

beforeEach(async () => {
  server = makeServer()
  home = await server.household()
  addShow(server, "tt1", "Alpha", 30)
  addShow(server, "tt2", "Beta", 30)
})

afterEach(() => server[Symbol.asyncDispose]())

const connect = (token = "a token") => home.call("connectTorBox", { token })

const ensure = () => server.run(Preparation.ensure(home.id))

const lastRun = () => {
  const run = server.runs.at(-1)

  if (!run) throw new Error("No Preparation Run was started")

  return run
}

const attempt = () => server.run(Preparation.attemptDue(lastRun()))

const runs = () => server.rows("select id, status, failure_reason from tv_preparation_runs order by created_at, rowid")

const statusOf = (runId: string) => runs().find((run) => run["id"] === runId)?.["status"]

const itemsOf = (runId: string) => server.rows(`select * from tv_preparation_items where run_id = '${runId}' order by sequence`)

const messages = () => new Set(itemsOf(lastRun().runId).map((item) => item["message"]))

const next = async (count: number, channelId?: string) => {
  const { schedule } = await home.call("getTvChannel", { channelId: channelId ?? (await home.channel("tv")).id })

  return schedule.slice(0, count).map((programme) => programme.videoId)
}

const preparation = async (channelId?: string) => home.call("getPreparation", { channelId: channelId ?? (await home.channel("tv")).id })

/** A show of one episode, so a run has one programme to look for. */
const approveOneEpisode = async () => {
  addShow(server, "tt3", "Gamma", 1)
  await approve(home, "show", "tt3")
}

/** Goes on with the run and answers how many minutes each round waits for the next. */
const minutesBetween = async (rounds: number) => {
  const minutes: Array<number> = []

  for (let round = 0; round < rounds; round += 1) {
    const { waitMs } = await attempt()

    minutes.push(Math.round(waitMs / 60_000))
    server.wait({ minutes: waitMs / 60_000 })
  }

  return minutes
}

describe("a Preparation Run", () => {
  it("is not started without TorBox, or without anything to play", async () => {
    await approve(home, "show", "tt1")
    expect(server.runs).toEqual([])

    const other = await server.household()

    await other.call("connectTorBox", { token: "a token" })
    expect(server.runs).toEqual([])
    expect(await preparation()).toBeNull()
  })

  it("is started for the next five programmes when TorBox is connected", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")
    await connect()

    expect(server.runs).toEqual([{ runId: expect.any(String), householdId: home.id }])

    const shown = await preparation()

    expect(shown?.isActive).toBe(true)
    expect(shown?.items.map((item) => item.videoId)).toEqual(await next(5))
    expect(shown?.items.every((item) => item.status === "queued")).toBe(true)
  })

  it("is started once, however often it is asked for", async () => {
    await approve(home, "show", "tt1")
    await connect()
    await ensure()
    await Promise.all([ensure(), ensure(), ensure()])

    expect(server.runs).toHaveLength(1)
  })

  it("is started once when several requests ask at the same time", async () => {
    await approve(home, "show", "tt1")
    await connect()
    await attempt()
    server.exec("delete from tv_preparation_runs")
    await Promise.all(Array.from({ length: 6 }, ensure))

    expect(runs()).toHaveLength(1)
    expect(server.runs).toHaveLength(2)
    expect(itemsOf(lastRun().runId)).toHaveLength(5)
  })

  it("is not started when everything next is ready", async () => {
    await approveOneEpisode()
    addSource(server, "tt3:1:1")
    await connect()
    expect(await attempt()).toEqual({ isDone: true, waitMs: 0 })

    await ensure()
    expect(server.runs).toHaveLength(1)
  })

  it("is replaced when the Channel moves on", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")
    await connect()

    const first = lastRun().runId
    const [, second = ""] = await next(2)

    await server.run(Tv.advanceTo(await home.channel("tv"), second))
    await ensure()

    expect(server.runs).toHaveLength(2)
    expect(server.stopped).toEqual([first])
    expect(statusOf(first)).toBe("cancelled")
    expect(itemsOf(first).every((item) => item["status"] === "cancelled")).toBe(true)
    expect(itemsOf(lastRun().runId).map((item) => item["video_id"])).toEqual(await next(5))
  })

  it("takes the first programme of every Channel before the second of any", async () => {
    const one = await home.channel("tv")
    const two = await home.call("createChannel", { type: "tv", name: "Second" })
    const both = [one.id, two.id]

    await approve(home, "show", "tt1", both)
    await approve(home, "show", "tt2", both)
    await server.run(Tv.advanceTo(one, (await next(4, one.id))[3] ?? ""))
    await connect()

    expect(itemsOf(lastRun().runId).map((item) => item["channel_id"])).toEqual([...both, ...both, ...both, ...both, ...both])

    for (const id of both) expect((await preparation(id))?.items.map((item) => item.videoId)).toEqual(await next(5, id))
  })

  it("shows nothing of it to another Household", async () => {
    await approve(home, "show", "tt1")
    await connect()

    const other = await server.household()

    expect(await other.call("getPreparation", { channelId: (await home.channel("tv")).id })).toBeNull()
  })

  it("is marked as failed when it cannot be started, and is tried again", async () => {
    await approve(home, "show", "tt1")
    server.exec(`update households set torbox_token_ciphertext = 'x', torbox_token_iv = 'x', torbox_token_updated_at = 'x'`)

    const broken = Effect.provideService(Preparation.ensure(home.id), PreparationWorkflow, {
      start: () => Effect.fail(new Cause.UnknownError("Workflows are down")),
      stop: () => Effect.void,
    })

    await server.run(Effect.flip(broken))
    expect(runs()).toMatchObject([{ status: "failed", failure_reason: "Preparation could not be started." }])
    expect(server.runs).toEqual([])

    await ensure()
    expect(server.runs).toHaveLength(1)
  })
})

describe("doing a run", () => {
  it("prepares five programmes at a time, and ends when all are ready", async () => {
    const one = await home.channel("tv")
    const two = await home.call("createChannel", { type: "tv", name: "Second" })

    await approve(home, "show", "tt1", [one.id])
    await approve(home, "show", "tt2", [two.id])

    for (const show of ["tt1", "tt2"]) for (let episode = 1; episode <= 5; episode += 1) addSource(server, `${show}:1:${episode}`)

    await connect()

    expect(await attempt()).toEqual({ isDone: false, waitMs: 0 })
    expect(itemsOf(lastRun().runId).filter((item) => item["status"] === "ready")).toHaveLength(5)
    expect(statusOf(lastRun().runId)).toBe("running")

    expect(await attempt()).toEqual({ isDone: true, waitMs: 0 })
    expect(statusOf(lastRun().runId)).toBe("completed")
    expect((await preparation())?.isActive).toBe(false)
    expect(server.rows("select * from stream_selections where download_pending = 0")).toHaveLength(10)
  })

  it("looks less and less often for an episode nobody has", async () => {
    await approveOneEpisode()
    await connect()

    expect(await minutesBetween(9)).toEqual([5, 5, 5, 15, 15, 15, 15, 30, 30])
    expect((await preparation())?.items).toMatchObject([{ status: "trying" }])
  })

  it("looks every five minutes after a download, until it is ready", async () => {
    await approveOneEpisode()

    const source = addSource(server, "tt3:1:1", { isCached: false })

    Object.assign(source, { speed: 1000 })
    await connect()

    expect(await minutesBetween(6)).toEqual([5, 5, 5, 5, 5, 5])
    expect((await preparation())?.items).toMatchObject([{ status: "downloading", message: "TorBox is downloading this episode." }])

    source.isCached = true
    expect(await attempt()).toEqual({ isDone: true, waitMs: 0 })
    expect((await preparation())?.items).toMatchObject([{ status: "ready", message: "Ready to play." }])
  })

  it("does nothing before a programme is due", async () => {
    await approveOneEpisode()
    await connect()
    await attempt()

    const asked = server.outside.requests.length

    server.wait({ minutes: 2 })

    const { isDone, waitMs } = await attempt()

    expect(isDone).toBe(false)
    expect(Math.round(waitMs / 60_000)).toBe(3)
    expect(server.outside.requests).toHaveLength(asked)
  })

  it("tells the Parent what is wrong", async () => {
    await approveOneEpisode()
    await connect()

    await attempt()
    expect(messages()).toEqual(new Set(["No matching sources were found. Searching again next round."]))

    addSource(server, "tt3:1:1").files = [{ id: 1, name: "Gamma.S01E09.mkv", size: 1 }]
    server.wait({ minutes: 6 })
    await attempt()
    expect(messages()).toEqual(new Set(["A source did not contain this episode. The next round tries another."]))

    server.wait({ minutes: 6 })
    await attempt()
    expect(messages()).toEqual(new Set(["Every known source has been tried. Searching again next round."]))

    server.outside.broken.set("zilean", 500)
    server.outside.broken.set("knaben", 500)
    server.wait({ minutes: 20 })
    await attempt()
    expect(messages()).toEqual(new Set(["A service did not answer. Trying again next round."]))
  })

  it("waits half an hour when TorBox refuses the account, and says so", async () => {
    await approveOneEpisode()
    addSource(server, "tt3:1:1")
    await connect()
    server.outside.rejectedTokens.add("a token")

    expect(await minutesBetween(1)).toEqual([30])
    expect(messages()).toEqual(new Set(["TorBox refused this Household's token. Connect TorBox again in Settings."]))
  })

  it("ends after eight hours, and never waits past them", async () => {
    await approveOneEpisode()
    await connect()
    await minutesBetween(9)

    const before = await minutesBetween(12)

    expect(before.at(-1)).toBeLessThan(30)
    expect(await attempt()).toEqual({ isDone: true, waitMs: 0 })
    expect(statusOf(lastRun().runId)).toBe("completed")
    expect((await preparation())?.items).toMatchObject([{ status: "unavailable", message: "The preparation window ended." }])
  })

  it("ends when TorBox is no longer connected", async () => {
    await approve(home, "show", "tt1")
    await connect()
    server.exec("update households set torbox_token_ciphertext = null, torbox_token_iv = null")

    expect(await attempt()).toEqual({ isDone: true, waitMs: 0 })
    expect(runs()).toMatchObject([{ status: "failed", failure_reason: "TorBox is not connected." }])
  })

  it("does nothing more for a run that was replaced", async () => {
    await approve(home, "show", "tt1")
    await connect()

    const [first] = server.runs

    if (!first) throw new Error("No Preparation Run was started")

    await connect("another token")

    const asked = server.outside.requests.length

    expect(await server.run(Preparation.attemptDue(first))).toEqual({ isDone: true, waitMs: 0 })
    expect(server.outside.requests).toHaveLength(asked)
  })

  it("does not bring a run back that is stopped while it is looking", async () => {
    await approveOneEpisode()
    addSource(server, "tt3:1:1")
    await connect()

    server.outside.intercept = async (service) => {
      if (service === "zilean") await server.run(Preparation.stop(home.id, "Stopped by the test"))

      return undefined
    }

    await attempt()
    expect(statusOf(lastRun().runId)).toBe("cancelled")
    expect((await preparation())?.items).toMatchObject([{ status: "cancelled", message: "Stopped by the test" }])
  })

  it("is marked as failed when it breaks down", async () => {
    await approve(home, "show", "tt1")
    await connect()
    await server.run(Preparation.fail(lastRun().runId))

    expect(statusOf(lastRun().runId)).toBe("failed")
    expect((await preparation())?.isActive).toBe(false)
  })

  it.each([
    { sources: "nobody has", hasSource: false },
    { sources: "that take all night to download", hasSource: true },
  ])("is over within the 500 rounds the Workflow makes, on five Channels with episodes $sources", async ({ hasSource }) => {
    const channels = [await home.channel("tv")]

    for (const name of ["Second", "Third", "Fourth", "Fifth"]) channels.push(await home.call("createChannel", { type: "tv", name }))

    for (const [index, channel] of channels.entries()) {
      const show = `tt5${index}`

      addShow(server, show, `Show ${index}`, 5)
      await approve(home, "show", show, [channel.id])

      for (let episode = 1; hasSource && episode <= 5; episode += 1) {
        Object.assign(addSource(server, `${show}:1:${episode}`, { isCached: false }), { speed: 1 })
      }
    }

    await connect()

    let rounds = 0
    let isDone = false

    while (!isDone && rounds < 500) {
      const state = await attempt()

      rounds += 1
      isDone = state.isDone
      server.wait({ minutes: state.waitMs / 60_000 })
    }

    expect(isDone).toBe(true)
  }, 120_000)
})

describe("connecting and disconnecting TorBox", () => {
  it("starts again with another account", async () => {
    await approve(home, "show", "tt1")
    await connect()

    const first = lastRun().runId

    await connect("another token")

    expect(server.stopped).toEqual([first])
    expect(statusOf(first)).toBe("cancelled")
    expect(server.runs).toHaveLength(2)
    expect(statusOf(lastRun().runId)).toBe("queued")
  })

  it("stops the run, and forgets the streams of the account", async () => {
    await approve(home, "show", "tt1")
    addSource(server, "tt1:1:1")
    await connect()
    await attempt()
    expect(server.rows("select * from stream_selections")).toHaveLength(1)

    await home.call("disconnectTorBox", {})

    expect(server.stopped).toEqual([lastRun().runId])
    expect((await preparation())?.isActive).toBe(false)
    expect((await preparation())?.items.map((item) => item.status)).toEqual(["ready", "cancelled", "cancelled", "cancelled", "cancelled"])
    expect(server.rows("select * from stream_selections")).toEqual([])

    await ensure()
    expect(server.runs).toHaveLength(1)
  })
})

describe("every quarter of an hour", () => {
  it("leaves Households alone that are ready, being prepared, or without TorBox", async () => {
    await approveOneEpisode()
    addSource(server, "tt3:1:1")
    await connect()
    await server.run(Preparation.ensureAll)
    expect(server.runs).toHaveLength(1)

    await attempt()
    await server.run(Preparation.ensureAll)

    const other = await server.household()

    await approve(other, "show", "tt1")
    await server.run(Preparation.ensureAll)
    expect(server.runs).toHaveLength(1)
  })

  it("prepares again when the streams are a day old", async () => {
    await approveOneEpisode()
    addSource(server, "tt3:1:1")
    await connect()
    await attempt()
    server.wait({ hours: 25 })
    await server.run(Preparation.ensureAll)

    expect(server.runs).toHaveLength(2)
    expect(await attempt()).toEqual({ isDone: true, waitMs: 0 })

    await server.run(Preparation.ensureAll)
    expect(server.runs).toHaveLength(2)
  })

  it("only looks at the next five programmes", async () => {
    await approve(home, "show", "tt1")

    for (let episode = 1; episode <= 5; episode += 1) addSource(server, `tt1:1:${episode}`)

    await connect()
    await attempt()
    await server.run(Preparation.ensureAll)

    expect(server.runs).toHaveLength(1)
  })

  it("replaces a run that was lost", async () => {
    await approve(home, "show", "tt1")
    await connect()

    const lost = lastRun().runId

    server.wait({ hours: 7 })
    await server.run(Preparation.ensureAll)
    expect(server.runs).toHaveLength(1)
    expect((await preparation())?.isActive).toBe(true)

    server.wait({ hours: 2 })
    expect((await preparation())?.isActive).toBe(false)

    await server.run(Preparation.ensureAll)
    expect(server.runs).toHaveLength(2)
    expect(statusOf(lost)).toBe("cancelled")
  })

  it("goes on to the next Household when one fails", async () => {
    const other = await server.household()

    await approve(home, "show", "tt1")
    await approve(other, "show", "tt1")
    server.exec("update households set torbox_token_ciphertext = 'x', torbox_token_iv = 'x', torbox_token_updated_at = 'x'")

    const started: Array<string> = []

    await server.run(
      Effect.provideService(Preparation.ensureAll, PreparationWorkflow, {
        start: ({ householdId }) =>
          householdId === home.id ? Effect.fail(new Cause.UnknownError("Broken")) : Effect.sync(() => void started.push(householdId)),
        stop: () => Effect.void,
      }),
    )

    expect(started).toEqual([other.id])
  })
})

describe("the daily clean-up", () => {
  it("keeps the last ten runs, and any that is still going", async () => {
    await approve(home, "show", "tt1")
    await connect()
    await server.run(Preparation.stop(home.id, "Stopped by the test"))

    const old = (index: number, status: string) =>
      `insert into tv_preparation_runs (id, household_id, status, requested_count, deadline_at, created_at, updated_at)
       values ('${status}-${index}', '${home.id}', '${status}', 1, 'x', '2020-01-${10 + index}', 'x')`

    for (let index = 1; index <= 12; index += 1) server.exec(old(index, "completed"))

    server.exec(old(0, "running"))
    await server.run(Upkeep.dropOldRows)

    const kept = runs().map((run) => run["id"])

    expect(kept).toHaveLength(11)
    expect(kept).toContain("running-0")
    expect(kept).toContain(lastRun().runId)
    expect(kept).not.toContain("completed-3")
    expect(kept).toContain("completed-4")
  })
})
