import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { addMovie, addShow, addSource, approve, type Home, makeServer, type TestServer } from "./harness"
import { DOWNLOAD_HOST } from "./outside"

let server: TestServer
let home: Home

beforeEach(async () => {
  server = makeServer()
  home = await server.household()
  addShow(server, "tt1", "Alpha", 30)
  addShow(server, "tt2", "Beta", 30)
  addMovie(server, "tt8", "Ocean")
  addMovie(server, "tt9", "Forest")
})

afterEach(() => server[Symbol.asyncDispose]())

const HOLDING_CLIP = 99_411

const SIGN_OFF_CLIP = 93_967

interface Video {
  readonly id: string
  readonly season: number
  readonly episode: number
  readonly streams: ReadonlyArray<{ readonly url: string }>
}

interface Meta {
  readonly id: string
  readonly poster: string
  readonly behaviorHints?: { readonly defaultVideoId: string }
  readonly videos: ReadonlyArray<Video>
}

const meta = async (type: "series" | "movie", id = type === "series" ? "kids-channels:tv" : "kids-channels:movie") => {
  const { meta: found } = await (await home.ask(`meta/${type}/${encodeURIComponent(id)}.json`)).json<{ meta: Meta | null }>()

  if (!found) throw new Error(`Stremio got no ${id}`)

  return found
}

const urlOf = (video: Video | undefined) => video?.streams[0]?.url ?? ""

const connect = () => home.call("connectTorBox", { token: "a token" })

describe("the add-on", () => {
  it("has the manifest installed copies know", async () => {
    const response = await home.ask("manifest.json")

    expect(response.headers.get("access-control-allow-origin")).toBe("*")
    expect(await response.json()).toMatchObject({
      id: `community.kids-channels.${home.id}`,
      version: "0.4.2",
      resources: ["catalog", "meta"],
      types: ["series", "movie"],
      catalogs: [{ id: "kids-tv-channel" }, { id: "kids-movie-channel" }],
      behaviorHints: { configurable: true, configurationRequired: false },
    })
  })

  it("sends Configure to the Parent Page", async () => {
    const response = await home.ask("configure")

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe(`https://kids.test/households/${home.secret}`)
  })

  it("lists every Channel, the first two under their old ids", async () => {
    const extra = await home.call("createChannel", { type: "tv", name: "Bedtime" })
    const ids = async (path: string) => (await (await home.ask(path)).json<{ metas: ReadonlyArray<{ id: string }> }>()).metas.map((each) => each.id)

    expect(await ids("catalog/series/kids-tv-channel.json")).toEqual(["kids-channels:tv", `kids-channels:tv:${extra.id}`])
    expect(await ids("catalog/movie/kids-movie-channel.json")).toEqual(["kids-channels:movie"])
    expect(await ids("catalog/movie/kids-tv-channel.json")).toEqual([])
  })

  it.each(["GET", "HEAD"])("knows nothing of another Household's secret (%s)", async (method) => {
    expect((await home.ask("https://kids.test/addons/unknown/manifest.json", { method })).status).toBe(404)
  })

  it.each(["nothing", "meta/series", "meta/other/kids-channels:tv.json", "play/series/x", "media/movie-sign-off/x/a/b.mp4", "meta/series/%E0%A4%A.json"])(
    "answers %s without failing",
    async (path) => {
      expect((await home.ask(path)).status).toBeLessThan(500)
    },
  )

  it("answers a preflight, and refuses to be written to", async () => {
    expect((await home.ask("manifest.json", { method: "OPTIONS" })).status).toBe(204)
    expect((await home.ask("manifest.json", { method: "POST" })).status).toBe(405)
  })
})

describe("a TV Channel in Stremio", () => {
  it("is one season in the order of the schedule, playing by itself", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    const { videos, behaviorHints } = await meta("series")

    expect(videos).toHaveLength(20)
    expect(videos.map((video) => [video.season, video.episode])).toEqual(videos.map((_, index) => [1, index + 1]))
    expect(behaviorHints?.defaultVideoId).toBe(videos[0]?.id)
    expect(urlOf(videos[0])).toBe(
      `https://kids.test/addons/${home.secret}/play/series/${(await home.channel("tv")).id}/${encodeURIComponent(videos[0]?.id ?? "")}`,
    )
  })

  it("plays from TorBox and moves on to what is watched", async () => {
    await approve(home, "show", "tt1")
    await connect()
    addSource(server, "tt1:1:1")
    const second = addSource(server, "tt1:1:2")
    const { videos } = await meta("series")
    const response = await home.ask(urlOf(videos[1]))

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe(`https://${DOWNLOAD_HOST}/${second.hash}/1`)
    expect(response.headers.get("referrer-policy")).toBe("no-referrer")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect((await meta("series")).videos[0]?.id).toBe("tt1:1:2")
  })

  it("does not move when Stremio only looks whether an address works", async () => {
    await approve(home, "show", "tt1")

    const { videos } = await meta("series")
    const response = await home.ask(urlOf(videos[5]), { method: "HEAD" })

    expect(response.status).toBe(200)
    expect(response.headers.get("accept-ranges")).toBe("bytes")
    expect((await meta("series")).videos[0]?.id).toBe("tt1:1:1")
  })

  it("shows the holding clip for an episode nobody has, and brings it back after two others", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")
    await connect()

    const [first, second] = (await meta("series")).videos
    const response = await home.ask(urlOf(first))

    expect(response.status).toBe(200)
    expect((await response.arrayBuffer()).byteLength).toBe(HOLDING_CLIP)
    expect(response.headers.get("cache-control")).toBe("no-store")

    const after = await meta("series")

    expect(after.videos[0]?.id).toBe(second?.id)
    expect(after.videos[2]?.id).toBe(first?.id)
  })

  it("keeps its place when TorBox refuses the account", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")
    await connect()
    server.outside.rejectedTokens.add("a token")

    const { videos } = await meta("series")

    addSource(server, videos[0]?.id ?? "")
    expect((await (await home.ask(urlOf(videos[0]))).arrayBuffer()).byteLength).toBe(HOLDING_CLIP)
    expect((await meta("series")).videos[0]?.id).toBe(videos[0]?.id)
  })

  it("moves on without TorBox, showing the holding clip", async () => {
    await approve(home, "show", "tt1")

    const { videos } = await meta("series")

    expect((await (await home.ask(urlOf(videos[1]))).arrayBuffer()).byteLength).toBe(HOLDING_CLIP)
    expect((await meta("series")).videos[0]?.id).toBe(videos[1]?.id)
  })

  it("refuses an episode that is not on the Channel", async () => {
    await approve(home, "show", "tt1")

    expect((await home.ask(`play/series/${(await home.channel("tv")).id}/tt2:1:1`)).status).toBe(404)
  })

  it("does not play another Household's Channel", async () => {
    await approve(home, "show", "tt1")

    const other = await server.household()

    expect((await other.ask(`play/series/${(await home.channel("tv")).id}/tt1:1:1`)).status).toBe(404)
  })
})

describe("a Movie Channel in Stremio", () => {
  it("plays the movie and then the sign-off, which moves it on", async () => {
    await approve(home, "movie", "tt8")
    await approve(home, "movie", "tt9")
    await connect()
    addSource(server, "tt8")
    addSource(server, "tt9")

    const { videos } = await meta("movie")

    expect(videos).toHaveLength(2)
    expect((await home.ask(urlOf(videos[0]))).status).toBe(302)

    expect((await home.ask(urlOf(videos[1]), { method: "HEAD" })).status).toBe(200)
    expect((await meta("movie")).videos[0]?.id).toBe(videos[0]?.id)

    const signOff = await home.ask(urlOf(videos[1]))

    expect((await signOff.arrayBuffer()).byteLength).toBe(SIGN_OFF_CLIP)
    expect((await meta("movie")).videos[0]?.id).not.toBe(videos[0]?.id)
  })

  it("moves on from a movie left during the credits, but not from one left half way", async () => {
    await approve(home, "movie", "tt8")
    await approve(home, "movie", "tt9")
    await connect()
    addSource(server, "tt8")
    addSource(server, "tt9")

    const { videos } = await meta("movie")

    await home.ask(urlOf(videos[0]))
    server.wait({ minutes: 50 })
    expect((await meta("movie")).videos[0]?.id).toBe(videos[0]?.id)

    server.wait({ minutes: 45 })
    expect((await meta("movie")).videos[0]?.id).not.toBe(videos[0]?.id)

    // A player seeking in it still gets it.
    expect((await home.ask(urlOf(videos[0]))).status).toBe(302)
  })

  it("says why a movie cannot play", async () => {
    await approve(home, "movie", "tt8")

    const { videos } = await meta("movie")

    expect((await home.ask(urlOf(videos[0]))).status).toBe(503)

    await connect()
    expect((await home.ask(urlOf(videos[0]))).status).toBe(404)

    server.outside.rejectedTokens.add("a token")
    addSource(server, "tt8")
    expect((await home.ask(urlOf(videos[0]))).status).toBe(503)
  })
})

describe("the clips", () => {
  const range = async (value: string) => {
    const { videos } = await meta("movie")
    const response = await home.ask(urlOf(videos[1]), { headers: { range: value } })

    return { status: response.status, range: response.headers.get("content-range"), size: (await response.arrayBuffer()).byteLength }
  }

  it("can be asked for in parts", async () => {
    await approve(home, "movie", "tt8")

    expect(await range("bytes=0-99")).toEqual({ status: 206, range: `bytes 0-99/${SIGN_OFF_CLIP}`, size: 100 })
    expect(await range("bytes=-100")).toEqual({ status: 206, range: `bytes ${SIGN_OFF_CLIP - 100}-${SIGN_OFF_CLIP - 1}/${SIGN_OFF_CLIP}`, size: 100 })
    expect(await range(`bytes=${SIGN_OFF_CLIP}-`)).toEqual({ status: 416, range: `bytes */${SIGN_OFF_CLIP}`, size: 0 })
  })
})

describe("installs from before the Channels played by themselves", () => {
  const streams = async (type: string, id: string) =>
    (await (await home.ask(`stream/${type}/${encodeURIComponent(id)}.json`)).json<{ streams: ReadonlyArray<{ url: string }> }>()).streams

  it("are told of a stream only when it is ready, and it plays without moving the Channel", async () => {
    await approve(home, "show", "tt1")
    await connect()
    addSource(server, "tt1:1:1")

    expect(await streams("series", "tt1:1:1")).toEqual([])
    expect(server.outside.asked("zilean")).toEqual([])

    const { videos } = await meta("series")

    await home.ask(urlOf(videos[0]))

    const [offered] = await streams("series", "tt1:1:1")

    expect((await home.ask(offered?.url ?? "")).headers.get("location")).toContain(DOWNLOAD_HOST)
    expect((await meta("series")).videos[0]?.id).toBe("tt1:1:1")
  })

  it.each(["kids-channels:movie-sign-off:0:1", "kids-channels:movie-sign-off:abc:0:1"])("get the sign-off for %s", async (id) => {
    expect((await streams("movie", id))[0]?.url).toBe("https://kids.test/assets/movie-sign-off.mp4")
  })

  it("are told that an old signed link has run out", async () => {
    expect((await home.ask("resolve/abc.def")).status).toBe(410)
  })
})
