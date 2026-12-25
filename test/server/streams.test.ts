import { Redacted } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Streams from "~/server/streams"
import * as Upkeep from "~/server/upkeep"
import { addMovie, addShow, addSource, approve, type Home, makeServer, type TestServer } from "./harness"
import { DOWNLOAD_HOST, type FakeSource } from "./outside"

let server: TestServer
let home: Home

beforeEach(async () => {
  server = makeServer()
  home = await server.household()
  addShow(server, "tt1", "Alpha", 30)
  addMovie(server, "tt8", "Ocean")
})

afterEach(() => server[Symbol.asyncDispose]())

const HOLDING_CLIP = 99_411

const EPISODE = "tt1:1:2"

const token = Redacted.make("a token")

const keyFor = (videoId: string) => ({ householdId: home.id, type: videoId.includes(":") ? "series" : "movie", videoId }) as const

const select = (videoId = EPISODE, search: Partial<Streams.Search> = {}) =>
  server.run(Streams.select(keyFor(videoId), { token, readyWithinMs: 1, ...search }))

const prepared = (videoId = EPISODE) => server.run(Streams.prepared(keyFor(videoId)))

const bans = () => server.rows("select info_hash, reason, failed_at, retry_at from stream_candidate_failures order by failed_at")

const minutesBanned = () =>
  bans().map((ban) => (Date.parse(String(ban["retry_at"])) - Date.parse(String(ban["failed_at"]))) / 60_000)

const hashOf = (digit: string) => digit.repeat(40)

const file = (name: string, id = 1, size = 1_000_000_000) => ({ id, name, size })

/** A torrent in TorBox that only Knaben lists, by this name. */
const addHit = (title: string, hash: string, { isCached = true, seeders = 1, files = [file(`${title}/Alpha.S01E02.mkv`)] } = {}) => {
  const source: FakeSource = { hash, title, imdbId: "", files, isCached }

  server.outside.sources.push(source)
  server.outside.hits.push({ title, hash, seeders })

  return source
}

/** A torrent Zilean lists for the show's first season as a whole. */
const addPack = (episodes: ReadonlyArray<number>) => {
  const source: FakeSource = {
    hash: hashOf("a"),
    title: "Alpha S01 1080p",
    imdbId: "tt1",
    seasons: [1],
    episodes: [],
    files: episodes.map((episode) => file(`Alpha S01/Alpha.S01E0${episode}.mkv`, episode)),
    isCached: true,
  }

  server.outside.sources.push(source)

  return source
}

/** Makes every look at a torrent take six seconds, so the wait for its files is soon over. */
const passTimeWhileWaiting = () => {
  server.outside.intercept = (_, path) => {
    if (path.includes("/mylist")) server.wait({ minutes: 0.1 })

    return undefined
  }
}

const connect = () => home.call("connectTorBox", { token: "a token" })

const addressFor = async (videoId: string) => `play/series/${(await home.channel("tv")).id}/${videoId}`

const scheduled = async () => {
  const { schedule } = await home.call("getTvChannel", { channelId: (await home.channel("tv")).id })

  return schedule.map((programme) => programme.videoId)
}

describe("choosing a source", () => {
  beforeEach(() => approve(home, "show", "tt1"))

  it("finds the episode in a season pack, and keeps the choice without asking anyone again", async () => {
    const pack = addPack([1, 2, 3])
    const outcome = await select()

    expect(outcome).toMatchObject({ status: "ready", stream: { infoHash: pack.hash, fileId: 2, filename: "Alpha.S01E02.mkv" } })

    const asked = server.outside.requests.length

    expect(await select()).toEqual(outcome)
    expect(server.outside.requests).toHaveLength(asked)
  })

  it("goes on when a torrent does not hold the episode, and leaves that one alone for a day", async () => {
    const wrong = addSource(server, EPISODE, { name: "first" })
    const right = addSource(server, EPISODE, { name: "second" })

    wrong.files = [file("Alpha.S01E01.mkv")]

    expect(await select()).toMatchObject({ status: "ready", stream: { infoHash: right.hash } })
    expect(server.outside.adds.map((add) => add.hash)).toEqual([wrong.hash, right.hash])
    expect(bans()).toMatchObject([{ info_hash: wrong.hash, reason: "wrong-files" }])
    expect(minutesBanned()).toEqual([24 * 60])
    expect(server.outside.torrents.map((torrent) => torrent.source.hash)).toEqual([right.hash])
  })

  it("does not download a torrent it has just found to hold the wrong files", async () => {
    addSource(server, EPISODE).files = [file("Alpha.S01E03.mkv")]

    expect(await select()).toEqual({ status: "unavailable", reason: "wrong-files" })
    expect(server.outside.adds).toEqual([expect.objectContaining({ onlyIfCached: true })])
    expect(await select()).toEqual({ status: "unavailable", reason: "sources-exhausted" })

    server.wait({ hours: 25 })
    expect(await select()).toEqual({ status: "unavailable", reason: "wrong-files" })
    expect(server.outside.adds).toHaveLength(2)
  })

  it("takes a torrent TorBox has over ten better ones it has not", async () => {
    for (const digit of "0123456789") addHit("Alpha S01E02 1080p", hashOf(digit), { isCached: false, seeders: 50 })

    const cached = addHit("Alpha S01E02 720p", hashOf("a"))

    expect(await select()).toMatchObject({ status: "ready", stream: { infoHash: cached.hash } })
    expect(server.outside.adds).toEqual([{ hash: cached.hash, onlyIfCached: true }])
  })

  it("prefers 1080p, then 2160p, whatever the peers", async () => {
    addHit("Alpha S01E02 720p", hashOf("a"), { seeders: 500 })
    addHit("Alpha S01E02 2160p", hashOf("b"), { seeders: 200 })
    addHit("Alpha S01E02 1080p", hashOf("c"), { seeders: 2 })

    expect(await select()).toMatchObject({ stream: { infoHash: hashOf("c"), quality: "1080p" } })
    expect(await select(EPISODE, { without: new Set([hashOf("c")]) })).toMatchObject({ stream: { infoHash: hashOf("b") } })
  })

  it("takes the one with more peers, and then the one an index put first", async () => {
    addHit("Alpha S01E02 1080p", hashOf("c"), { seeders: 3 })
    addHit("Alpha S01E02 1080p", hashOf("b"), { seeders: 3 })
    addHit("Alpha S01E02 1080p", hashOf("a"), { seeders: 1 })

    expect(await select()).toMatchObject({ stream: { infoHash: hashOf("c") } })
  })

  it("counts a torrent that both indexes list once, with its peers", async () => {
    const source = addSource(server, EPISODE)

    server.outside.hits.push({ title: "Alpha S01E02", hash: source.hash.toUpperCase(), seeders: 30 })
    source.files = [file("Alpha.S01E09.mkv")]

    await select()
    expect(server.outside.adds).toHaveLength(1)

    server.wait({ hours: 25 })
    source.files = [file("Alpha.S01E02.mkv")]
    await select()
    expect(server.rows("select seeders, quality from stream_selections")).toEqual([{ seeders: 30, quality: "1080p" }])
  })

  it("goes on without knowing which torrents TorBox has", async () => {
    const source = addSource(server, EPISODE)

    server.outside.intercept = (_, path) => (path.includes("/checkcached") ? 503 : undefined)

    expect(await select()).toMatchObject({ status: "ready", stream: { infoHash: source.hash } })
  })

  it("only believes a folder's name when it holds one video", async () => {
    const source = addSource(server, "tt1:1:1")

    source.files = [file("Alpha S01E01-E03/one.mkv", 1), file("Alpha S01E01-E03/two.mkv", 2)]
    expect(await select("tt1:1:1")).toEqual({ status: "unavailable", reason: "wrong-files" })

    addSource(server, EPISODE).files = [file("Alpha S01E02/video.mkv", 7)]
    expect(await select()).toMatchObject({ status: "ready", stream: { fileId: 7 } })
  })

  it("is not put off by a sample beside an episode named only by its folder", async () => {
    addSource(server, EPISODE).files = [file("Alpha S01E02/video.mkv", 1), file("Alpha S01E02/sample.mkv", 2, 20_000_000)]

    expect(await select()).toMatchObject({ status: "ready", stream: { fileId: 1 } })
  })
})

describe("a source found by its name", () => {
  it("is asked for by episode and by season", async () => {
    await approve(home, "show", "tt1")
    await select()

    expect(server.outside.searches.toSorted()).toEqual(["Alpha S01", "Alpha S01E02"])
  })

  it.each([
    "Alpha S01E02 1080p",
    "Alpha 2018 S01 Complete 1080p",
    "Alpha S01 Complete 1920x1080",
    "Alpha S01 Complete 1280x720",
    "[Group] Alpha 2018 S01E02",
    "[Group][WEB] Alpha S01 Complete",
  ])("may be called %s", async (title) => {
    await approve(home, "show", "tt1")
    addHit(title, hashOf("d"))

    expect(await select()).toMatchObject({ status: "ready", stream: { infoHash: hashOf("d") } })
  })

  it.each([
    "Alpha 1999 S01E02",
    "Alpha Extra S01E02",
    "Alpha S02 Complete",
    "Alpha S01E03",
    "Alpha S01 1x03",
    "Alpha S01 01x003",
    "[Group] Alpha Extra S01E02",
    "[Group] Alpha 1999 S01E02",
  ])("is another programme when called %s", async (title) => {
    await approve(home, "show", "tt1")
    addHit(title, hashOf("d"))

    expect(await select()).toEqual({ status: "unavailable", reason: "no-sources" })
    expect(server.outside.adds).toEqual([])
  })

  it("may give any year when the show's own is not known, but no other name", async () => {
    server.outside.titles.set("tt3", {
      type: "series",
      name: "Gamma",
      videos: [{ id: "tt3:1:2", season: 1, episode: 2, title: "Two", released: "2020-01-01T00:00:00.000Z" }],
    })
    await approve(home, "show", "tt3")
    addHit("Gamma Extra S01E02", hashOf("e"), { files: [file("Gamma.S01E02.mkv")] })
    expect(await select("tt3:1:2")).toEqual({ status: "unavailable", reason: "no-sources" })

    addHit("Gamma 1987 S01E02", hashOf("f"), { files: [file("Gamma.S01E02.mkv")] })
    expect(await select("tt3:1:2")).toMatchObject({ status: "ready", stream: { infoHash: hashOf("f") } })
  })

  it("may leave out an apostrophe", async () => {
    addShow(server, "tt4", "Bob's Boat", 3)
    await approve(home, "show", "tt4")
    addHit("Bobs.Boat.S01E02.1080p", hashOf("d"))

    expect(await select("tt4:1:2")).toMatchObject({ status: "ready" })
  })
})

describe("a movie", () => {
  it("is looked for with its year, and never downloaded", async () => {
    await approve(home, "movie", "tt8")
    addHit("Ocean 2010 1080p", hashOf("d"), { isCached: false })

    expect(await select("tt8")).toEqual({ status: "unavailable", reason: "sources-exhausted" })
    expect(server.outside.searches).toEqual(["Ocean 2010"])
    expect(server.outside.adds).toEqual([{ hash: hashOf("d"), onlyIfCached: true }])
    expect(server.outside.torrents).toEqual([])
  })

  it("is not taken from a torrent of another year", async () => {
    await approve(home, "movie", "tt8")
    addHit("Ocean 1994 1080p", hashOf("d"))

    expect(await select("tt8")).toEqual({ status: "unavailable", reason: "no-sources" })
  })
})

describe("when nobody answers", () => {
  beforeEach(() => approve(home, "show", "tt1"))

  it("does not say there are no sources while both indexes are down", async () => {
    server.outside.broken.set("zilean", 500)
    server.outside.broken.set("knaben", 500)

    expect(await select()).toEqual({ status: "unavailable", reason: "no-answer" })
  })

  it.each(["zilean", "knaben"] as const)("makes do with one index while %s is down", async (service) => {
    server.outside.broken.set(service, 500)
    expect(await select()).toEqual({ status: "unavailable", reason: "no-sources" })

    if (service === "zilean") addHit("Alpha S01E02", hashOf("d"))
    else addSource(server, EPISODE)

    expect(await select()).toMatchObject({ status: "ready" })
  })

  it.each(["not json", "{}", "null", '[{"raw_title":5}]', '{"hits":[null,{"title":"Alpha S01E02"}]}'])("copes with an index that says %s", async (body) => {
    server.outside.intercept = (service) => (service === "torbox" ? undefined : new Response(body))

    expect(await select()).toMatchObject({ status: "unavailable" })
    expect(bans()).toEqual([])
  })

  it("holds nothing against a source when TorBox breaks down", async () => {
    addSource(server, EPISODE)
    server.outside.broken.set("torbox", 500)

    expect(await select()).toEqual({ status: "unavailable", reason: "no-answer" })
    expect(bans()).toEqual([])

    server.outside.broken.clear()
    expect(await select()).toMatchObject({ status: "ready" })
  })

  it.each([
    [401, "account-refused"],
    [403, "account-refused"],
    [429, "account-full"],
  ])("stops at once when TorBox answers %i", async (status, reason) => {
    for (const name of ["one", "two", "three"]) addSource(server, EPISODE, { name })

    server.outside.intercept = (_, path) => (path.includes("/createtorrent") ? status : undefined)

    expect(await select()).toEqual({ status: "unavailable", reason })
    expect(server.outside.asked("torbox", "/createtorrent")).toHaveLength(1)
    expect(bans()).toEqual([])
  })

  it("takes a queued download for a full account, not a bad source", async () => {
    addSource(server, EPISODE)
    server.outside.intercept = (_, path) =>
      path.includes("/createtorrent") ? Response.json({ success: true, data: { queued_id: 5 } }) : undefined

    expect(await select()).toEqual({ status: "unavailable", reason: "account-full" })
    expect(bans()).toEqual([])
  })
})

describe("a download", () => {
  let source: ReturnType<typeof addSource>

  beforeEach(async () => {
    await approve(home, "show", "tt1")
    source = addSource(server, EPISODE, { isCached: false })
  })

  it("starts once when nothing is cached, and plays when it is done", async () => {
    expect(await select()).toMatchObject({ status: "downloading", stream: { fileId: 1 } })
    expect(await prepared()).toBeNull()

    server.wait({ minutes: 1 })
    Object.assign(source, { progress: 0.25 })
    expect(await select()).toMatchObject({ status: "downloading" })

    source.isCached = true
    expect(await select()).toMatchObject({ status: "ready", stream: { infoHash: source.hash } })
    expect(await prepared()).toMatchObject({ infoHash: source.hash })
    expect(server.outside.adds.map((add) => add.onlyIfCached)).toEqual([true, false])
  })

  it("is given up after five minutes without progress, and not before", async () => {
    await select()

    for (const progress of [0.1, 0.2, 0.3]) {
      Object.assign(source, { progress })
      server.wait({ minutes: 4 })
      expect(await select()).toMatchObject({ status: "downloading" })
    }

    server.wait({ minutes: 4 })
    expect(await select()).toMatchObject({ status: "downloading" })

    const other = addSource(server, EPISODE, { name: "other" })

    server.wait({ minutes: 2 })
    expect(await select()).toMatchObject({ status: "ready", stream: { infoHash: other.hash } })
    expect(bans()).toMatchObject([{ info_hash: source.hash, reason: "stalled" }])
    expect(server.outside.torrents.map((torrent) => torrent.source.hash)).toEqual([other.hash])
  })

  it("is not stalled while TorBox says it is moving", async () => {
    await select()
    Object.assign(source, { speed: 1000 })

    for (let index = 0; index < 4; index += 1) {
      server.wait({ minutes: 6 })
      expect(await select()).toMatchObject({ status: "downloading" })
    }
  })

  it.each(["error", "missingFiles", "stalled (no seeds)"])("is given up at once in the state %s", async (state) => {
    await select()
    Object.assign(source, { state })

    expect(await select()).toEqual({ status: "unavailable", reason: "sources-exhausted" })
    expect(bans()).toMatchObject([{ info_hash: source.hash, reason: state.toLowerCase() }])
    expect(server.outside.torrents).toEqual([])
  })

  it("is looked for again when it was deleted from TorBox", async () => {
    await select()
    server.outside.torrents.length = 0
    source.isCached = true

    expect(await select()).toMatchObject({ status: "ready" })
    expect(server.outside.torrents).toHaveLength(1)
  })

  it("goes on while TorBox does not answer", async () => {
    await select()
    server.outside.broken.set("torbox", 500)
    server.wait({ minutes: 20 })

    expect(await select()).toMatchObject({ status: "downloading" })
    expect(server.outside.torrents).toHaveLength(1)
  })

  it("is given up after a day", async () => {
    await select()
    server.wait({ hours: 25 })

    expect(await select()).toEqual({ status: "unavailable", reason: "sources-exhausted" })
    expect(bans()).toMatchObject([{ reason: "expired" }])
    expect(server.outside.torrents).toEqual([])
  })

  describe("that does not list its files yet", () => {
    beforeEach(async () => {
      source.files = []
      passTimeWhileWaiting()
      expect(await select()).toMatchObject({ status: "downloading", stream: { filename: "" } })
      server.outside.intercept = null
    })

    it("is kept, and its file is checked when it does", async () => {
      expect(await prepared()).toBeNull()

      server.wait({ minutes: 5 })
      expect(await select()).toMatchObject({ status: "downloading" })

      source.files = [file("Alpha.S01E01.mkv", 1), file("Alpha.S01E02.mkv", 2)]
      source.isCached = true
      expect(await select()).toMatchObject({ status: "ready", stream: { fileId: 2, filename: "Alpha.S01E02.mkv" } })
      expect(server.outside.adds.map((add) => add.onlyIfCached)).toEqual([true, false])
    })

    it("is dropped when they are the wrong ones", async () => {
      source.files = [file("Alpha.S01E03.mkv", 3)]
      source.isCached = true

      expect(await select()).toEqual({ status: "unavailable", reason: "sources-exhausted" })
      expect(bans()).toMatchObject([{ reason: "wrong-files" }])
      expect(await prepared()).toBeNull()
      expect(server.outside.torrents).toEqual([])
    })

    it("is dropped after a quarter of an hour, but only for another", async () => {
      server.wait({ minutes: 16 })

      expect(await select()).toEqual({ status: "unavailable", reason: "sources-exhausted" })
      expect(bans()).toMatchObject([{ reason: "slow-files" }])
      expect(minutesBanned()).toEqual([15])
      expect(server.outside.torrents).toEqual([])

      source.files = [file("Alpha.S01E02.mkv")]
      server.wait({ minutes: 16 })
      expect(await select()).toMatchObject({ status: "downloading" })
    })
  })
})

describe("a choice that is a day old", () => {
  beforeEach(() => approve(home, "show", "tt1"))

  it("is kept another day while it still plays, even with both indexes down", async () => {
    addSource(server, EPISODE)
    await select()
    server.wait({ hours: 25 })
    expect(await prepared()).toBeNull()

    server.outside.broken.set("zilean", 500)
    server.outside.broken.set("knaben", 500)

    expect(await select()).toMatchObject({ status: "ready" })
    expect(server.outside.torrents).toHaveLength(1)

    server.wait({ hours: 23 })
    expect(await prepared()).not.toBeNull()
  })

  it("is replaced when TorBox no longer has it", async () => {
    const old = addSource(server, EPISODE, { name: "old" })

    await select()
    server.wait({ hours: 25 })
    server.outside.torrents.length = 0
    server.outside.sources.splice(server.outside.sources.indexOf(old), 1)

    const next = addSource(server, EPISODE, { name: "next" })

    expect(await select()).toMatchObject({ status: "ready", stream: { infoHash: next.hash } })
  })

  it("is not lost because TorBox does not answer", async () => {
    addSource(server, EPISODE)
    await select()
    server.wait({ hours: 25 })
    server.outside.broken.set("torbox", 500)

    expect(await select()).toEqual({ status: "unavailable", reason: "no-answer" })

    server.outside.broken.clear()
    expect(await select()).toMatchObject({ status: "ready" })
    expect(server.outside.asked("zilean")).toHaveLength(1)
  })
})

describe("what is left in the TorBox account", () => {
  beforeEach(() => approve(home, "show", "tt1"))

  it("is a season pack that another episode still uses", async () => {
    addPack([1, 2])
    await select()

    expect(await select("tt1:1:3")).toEqual({ status: "unavailable", reason: "wrong-files" })
    expect(server.outside.torrents).toHaveLength(1)
    expect(await prepared()).toMatchObject({ fileId: 2 })
  })

  it("is the Parent's own torrent, even with the wrong files", async () => {
    const source = addSource(server, EPISODE)

    source.files = [file("Alpha.S01E03.mkv")]
    server.outside.addTorrent(source, Date.now() - 3_600_000)

    expect(await select()).toEqual({ status: "unavailable", reason: "wrong-files" })
    expect(server.outside.torrents).toHaveLength(1)
  })

  it("is nothing of ours once a stream has been out of use for some hours", async () => {
    const own = addSource(server, "tt1:1:1")

    server.outside.addTorrent(own, Date.now() - 3_600_000)
    addSource(server, EPISODE)
    await connect()
    await select("tt1:1:1")
    await select()
    expect(server.outside.torrents).toHaveLength(2)

    server.wait({ hours: 25 })
    await server.run(Upkeep.tidyTorrents)
    expect(server.outside.torrents).toHaveLength(2)

    server.wait({ hours: 6 })
    await server.run(Upkeep.tidyTorrents)
    expect(server.outside.torrents.map((torrent) => torrent.source.hash)).toEqual([own.hash])
  })

  it("is nothing of ours after the programme leaves the library", async () => {
    await connect()
    addSource(server, EPISODE)
    await select()

    const [programme] = await home.call("getLibrary", {})

    await home.call("removeProgramme", { programmeId: programme?.id ?? "" })
    server.wait({ hours: 200 })
    await server.run(Upkeep.tidyTorrents)

    expect(server.outside.torrents).toEqual([])
  })

  it("is nothing of ours when TorBox adds a torrent and then fails to show it", async () => {
    await approve(home, "movie", "tt8")
    addSource(server, "tt8")
    let looks = 0

    server.outside.intercept = (_, path) => {
      if (path.includes("/mylist")) looks += 1

      return path.includes("/mylist") && looks === 1 ? 500 : undefined
    }

    await select("tt8")

    expect(looks).toBe(2)
    expect(server.outside.torrents).toEqual([])
  })

  it("is nothing of ours when adding a torrent takes too long", async () => {
    addSource(server, EPISODE)
    server.outside.intercept = (_, path) => {
      if (path.includes("/createtorrent")) server.wait({ minutes: 1 })

      return undefined
    }

    expect(await select(EPISODE, { deadline: Date.now() + 6_000 })).toEqual({ status: "unavailable", reason: "out-of-time" })
    expect(server.outside.torrents).toEqual([])
  })
})

describe("a search with a time limit", () => {
  beforeEach(() => approve(home, "show", "tt1"))

  it("asks nobody once the time is up", async () => {
    const asked = server.outside.requests.length

    addSource(server, EPISODE)

    expect(await select(EPISODE, { deadline: Date.now() - 1 })).toEqual({ status: "unavailable", reason: "out-of-time" })
    expect(server.outside.requests).toHaveLength(asked)
  })

  it("does not take a search that was cut short for one that found nothing", async () => {
    server.outside.broken.set("knaben", "silent")

    expect(await select(EPISODE, { deadline: Date.now() + 200 })).toEqual({ status: "unavailable", reason: "out-of-time" })
  })

  it("stops at the source it was looking at, and holds nothing against it", async () => {
    for (const name of ["one", "two", "three"]) addSource(server, EPISODE, { name }).files = []

    expect(await select(EPISODE, { deadline: Date.now() + 700 })).toEqual({ status: "unavailable", reason: "out-of-time" })
    expect(server.outside.adds).toEqual([expect.objectContaining({ onlyIfCached: true })])
    expect(server.outside.torrents).toEqual([])
    expect(bans()).toEqual([])
  })
})

describe("two requests at once", () => {
  it("settle on one source, and leave no other in TorBox", async () => {
    await approve(home, "show", "tt1")

    const first = addSource(server, EPISODE, { name: "first" })

    addSource(server, EPISODE, { name: "second" })

    const [left, right] = await Promise.all([select(), select(EPISODE, { without: new Set([first.hash]) })])

    expect(server.outside.adds).toHaveLength(2)
    expect(left).toMatchObject({ status: "ready" })
    expect(right).toEqual(left)
    expect(server.rows("select torrent_id from stream_selections")).toEqual([{ torrent_id: String(server.outside.torrents[0]?.id) }])
    expect(server.outside.torrents).toHaveLength(1)
  })
})

describe("playing in Stremio", () => {
  beforeEach(async () => {
    addShow(server, "tt2", "Beta", 30)
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")
    await connect()
  })

  const isHoldingClip = async (response: Response) => (await response.arrayBuffer()).byteLength === HOLDING_CLIP

  it("goes on to another source when TorBox has lost the file of the first", async () => {
    const [current = ""] = await scheduled()
    const lost = addSource(server, current, { name: "lost" })
    const other = addSource(server, current, { name: "other" })

    expect((await home.ask(await addressFor(current))).headers.get("location")).toContain(lost.hash)

    const lostId = server.outside.torrents[0]?.id

    server.outside.intercept = (_, path) => (path.includes("/requestdl") && path.includes(`torrent_id=${lostId}&`) ? 404 : undefined)

    const response = await home.ask(await addressFor(current))

    expect(response.headers.get("location")).toBe(`https://${DOWNLOAD_HOST}/${other.hash}/1`)
    expect(server.rows("select info_hash from stream_selections")).toEqual([{ info_hash: other.hash }])
  })

  it("asks TorBox again when it fails once", async () => {
    const [current = ""] = await scheduled()
    let failures = 1

    addSource(server, current)
    server.outside.intercept = (_, path) => (path.includes("/requestdl") && failures-- > 0 ? 502 : undefined)

    expect((await home.ask(await addressFor(current))).status).toBe(302)
    expect(server.outside.asked("torbox", "/requestdl")).toHaveLength(2)
  })

  it("asks for an address for the viewer's own network", async () => {
    const [current = ""] = await scheduled()

    addSource(server, current)
    await home.ask(await addressFor(current), { headers: { "cf-connecting-ip": "198.51.100.20" } })

    expect(server.outside.asked("torbox", "/requestdl")[0]).toContain("user_ip=198.51.100.20")
  })

  it("does not move the Channel when a player asks for the same programme many times", async () => {
    const [current = ""] = await scheduled()

    addSource(server, current)

    const address = await addressFor(current)
    const responses = await Promise.all(Array.from({ length: 8 }, () => home.ask(address)))

    expect(responses.map((response) => response.status)).toEqual(Array.from({ length: 8 }, () => 302))
    expect((await scheduled())[0]).toBe(current)
    expect(server.outside.torrents).toHaveLength(1)
  })

  it("counts what came before an episode without a source as watched, but not that episode", async () => {
    const [current = "", next = ""] = await scheduled()

    expect(await isHoldingClip(await home.ask(await addressFor(next)))).toBe(true)

    const progress = server.rows("select next_video_id from channel_assignments order by next_video_id").map((row) => row["next_video_id"])

    expect(new Set(progress)).toEqual(new Set([current.replace(/1$/, "2"), next]))
  })

  it("goes on through a list Stremio opened before several episodes were put off", async () => {
    const list = await scheduled()

    for (const videoId of list.slice(0, 8)) expect((await home.ask(await addressFor(videoId))).status).toBe(200)
  })

  it("forgets that an episode had no source once it plays", async () => {
    const [current = ""] = await scheduled()

    await home.ask(await addressFor(current))
    expect(server.rows("select video_id from unavailable_episodes")).toEqual([{ video_id: current }])

    server.wait({ minutes: 6 })
    addSource(server, current)
    expect((await home.ask(await addressFor(current))).status).toBe(302)
    expect(server.rows("select video_id from unavailable_episodes")).toEqual([])
  })

  it("shows the holding clip in time when TorBox does not answer, and tries the episode again later", async () => {
    const [current = "", next] = await scheduled()

    addSource(server, current)
    server.outside.broken.set("torbox", "silent")

    const startedAt = Date.now()

    expect(await isHoldingClip(await home.ask(await addressFor(current)))).toBe(true)
    expect(Date.now() - startedAt).toBeLessThan(9_500)

    const after = await scheduled()

    expect(after[0]).toBe(next)
    expect(after).toContain(current)
    expect(bans()).toEqual([])
  }, 15_000)

  it("says a movie is still being prepared when the time is up", async () => {
    await approve(home, "movie", "tt8")
    addSource(server, "tt8")
    server.outside.intercept = (service) => {
      if (service === "zilean") server.wait({ minutes: 1 })

      return undefined
    }

    expect((await home.ask(`play/movie/${(await home.channel("movie")).id}/tt8`)).status).toBe(503)
  })

  it.each([401, 403, 429, 500])("does not move on to the next programme when TorBox answers %i", async (status) => {
    const [current, next = ""] = await scheduled()

    addSource(server, next)
    server.outside.intercept = (_, path) => (path.includes("/requestdl") ? status : undefined)

    expect(await isHoldingClip(await home.ask(await addressFor(next)))).toBe(true)
    expect((await scheduled())[0]).toBe(current)
  })
})

describe("the daily clean-up", () => {
  it("drops bans that are over, and keeps the rest", async () => {
    await approve(home, "show", "tt1")
    addSource(server, EPISODE).files = [file("Alpha.S01E03.mkv")]
    await select()

    server.wait({ hours: 23 })
    await server.run(Upkeep.dropOldRows)
    expect(bans()).toHaveLength(1)

    server.wait({ hours: 2 })
    await server.run(Upkeep.dropOldRows)
    expect(bans()).toEqual([])
  })

  it("drops a stream that is not in use any more only once its torrent has been dealt with", async () => {
    await approve(home, "show", "tt1")
    addSource(server, EPISODE)
    server.outside.addTorrent(addSource(server, "tt1:1:1"), Date.now() - 3_600_000)
    await select("tt1:1:1")
    await select()

    server.wait({ hours: 25 })
    await server.run(Upkeep.dropOldRows)
    expect(server.rows("select video_id from stream_selections")).toEqual([{ video_id: EPISODE }])

    server.wait({ hours: 24 * 8 })
    await server.run(Upkeep.dropOldRows)
    expect(server.rows("select video_id from stream_selections")).toEqual([])
  })
})
