import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Movies from "~/server/movies"
import * as Tv from "~/server/tv"
import * as Upkeep from "~/server/upkeep"
import { addMovie, addShow, addSource, approve, type Home, makeServer, type TestServer } from "./harness"

let server: TestServer
let home: Home

beforeEach(async () => {
  server = makeServer()
  home = await server.household()
})

afterEach(() => server[Symbol.asyncDispose]())

const count = (table: string) => server.rows(`select count(*) as count from ${table}`)[0]?.count

const videoIds = async () =>
  (await home.call("getTvChannel", { channelId: (await home.channel("tv")).id })).schedule.map((programme) => programme.videoId)

describe("new episodes", () => {
  it("bring back a show that had played to its end, on every Channel", async () => {
    addShow(server, "tt1", "Alpha", 2)
    addShow(server, "tt2", "Beta", 30)
    await approve(home, "show", "tt1")

    const channel = await home.channel("tv")

    // Past its last episode, which leaves the show with no next one.
    await server.run(Tv.advanceTo(channel, "tt1:1:2"))
    await approve(home, "show", "tt2")

    const beta = (await videoIds()).find((id) => id.startsWith("tt2:"))

    await server.run(Tv.advanceTo(channel, beta ?? ""))
    expect((await videoIds()).some((id) => id.startsWith("tt1:"))).toBe(false)

    addShow(server, "tt1", "Alpha", 4)
    server.wait({ hours: 25 })
    await server.run(Upkeep.findNewEpisodes)

    expect((await videoIds()).filter((id) => id.startsWith("tt1:"))).toEqual(["tt1:1:3", "tt1:1:4"])
  })

  it("are asked for once a day for each show", async () => {
    addShow(server, "tt1", "Alpha", 2)
    await approve(home, "show", "tt1")
    await server.run(Upkeep.findNewEpisodes)

    const asked = server.outside.asked("cinemeta", "tt1").length

    await server.run(Upkeep.findNewEpisodes)
    expect(server.outside.asked("cinemeta", "tt1")).toHaveLength(asked)

    server.wait({ hours: 25 })
    await server.run(Upkeep.findNewEpisodes)
    expect(server.outside.asked("cinemeta", "tt1")).toHaveLength(asked + 1)
  })

  it("wait a day when Cinemeta does not answer, and lose nothing", async () => {
    addShow(server, "tt1", "Alpha", 5)
    await approve(home, "show", "tt1")

    const before = await videoIds()

    server.outside.broken.set("cinemeta", 503)
    await server.run(Upkeep.findNewEpisodes)

    expect(await videoIds()).toEqual(before)
  })
})

describe("old torrents", () => {
  const play = async (videoId: string) => home.ask(`play/series/${(await home.channel("tv")).id}/${videoId}`)

  beforeEach(async () => {
    addShow(server, "tt1", "Alpha", 10)
    await approve(home, "show", "tt1")
    await home.call("connectTorBox", { token: "a token" })
  })

  it("are deleted from TorBox once their stream has been out of use", async () => {
    addSource(server, "tt1:1:1")
    await play("tt1:1:1")

    server.wait({ hours: 25 })
    await server.run(Upkeep.tidyTorrents)
    expect(server.outside.torrents).toHaveLength(1)

    server.wait({ hours: 6 })
    await server.run(Upkeep.tidyTorrents)
    expect(server.outside.torrents).toEqual([])
    expect(count("stream_selections")).toBe(0)
  })

  it("stay when the family had added them itself", async () => {
    server.outside.addTorrent(addSource(server, "tt1:1:1"), Date.now() - 86_400_000)
    await play("tt1:1:1")

    server.wait({ hours: 40 })
    await server.run(Upkeep.tidyTorrents)
    await server.run(Upkeep.dropOldRows)

    expect(server.outside.torrents).toHaveLength(1)
    expect(count("stream_selections")).toBe(0)
  })

  it("do not keep a row for ever when TorBox is not connected any more", async () => {
    addSource(server, "tt1:1:1")
    await play("tt1:1:1")
    server.exec("update households set torbox_token_ciphertext = null, torbox_token_iv = null")

    server.wait({ hours: 24 * 9 })
    await server.run(Upkeep.tidyTorrents)
    await server.run(Upkeep.dropOldRows)

    expect(count("stream_selections")).toBe(0)
  })

  it("are tried again when TorBox does not delete them", async () => {
    addSource(server, "tt1:1:1")
    await play("tt1:1:1")
    server.outside.intercept = (_, path) => (path.includes("/controltorrent") ? 502 : undefined)

    server.wait({ hours: 40 })
    await server.run(Upkeep.tidyTorrents)
    await server.run(Upkeep.dropOldRows)
    expect(server.outside.torrents).toHaveLength(1)

    server.outside.intercept = () => undefined
    await server.run(Upkeep.tidyTorrents)
    expect(server.outside.torrents).toEqual([])
    expect(count("stream_selections")).toBe(0)
  })

  it("stay when someone plays them just before they are deleted", async () => {
    addSource(server, "tt1:1:1")
    addSource(server, "tt1:1:2")
    await play("tt1:1:1")
    server.wait({ minutes: 30 })
    await play("tt1:1:2")

    const [, second] = server.outside.torrents

    server.wait({ hours: 40 })

    let isPlayed = false

    server.outside.intercept = async (_, path) => {
      if (isPlayed || !path.includes("/controltorrent")) return undefined

      isPlayed = true
      expect((await play("tt1:1:2")).status).toBe(302)

      return undefined
    }

    await server.run(Upkeep.tidyTorrents)

    expect(isPlayed).toBe(true)
    expect(server.outside.torrents).toEqual([second])
    expect(server.rows("select video_id from stream_selections")).toEqual([{ video_id: "tt1:1:2" }])
  })
})

describe("old rows", () => {
  it("go beyond the last ten, and what plays stays as it was", async () => {
    addShow(server, "tt1", "Alpha", 40)
    addShow(server, "tt2", "Beta", 40)
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    for (const id of ["tt11", "tt12", "tt13"]) {
      addMovie(server, id, `Movie ${id}`)
      await approve(home, "movie", id)
    }

    const [tv, movies] = [await home.channel("tv"), await home.channel("movie")]

    for (let index = 0; index < 14; index += 1) {
      await server.run(Tv.advanceTo(tv, (await videoIds())[1] ?? ""))

      const movie = await server.run(Movies.current(movies))

      if (movie) await server.run(Movies.finish(movies, movie))
    }

    const look = async () => ({
      tv: await home.call("getTvChannel", { channelId: tv.id }),
      movies: await home.call("getMovieChannel", { channelId: movies.id }),
    })

    const before = await look()

    expect(count("tv_advancement_history")).toBe(14)
    await server.run(Upkeep.dropOldRows)

    expect(count("tv_advancement_history")).toBe(10)
    expect(count("movie_playback_history")).toBe(10)
    expect(server.rows("select distinct cycle from movie_rotation")).toHaveLength(1)
    expect(await look()).toEqual(before)
    expect(before.tv.canUndo).toBe(true)
  })

  it("keep the advance that can still be undone, however old", async () => {
    addShow(server, "tt1", "Alpha", 40)
    await approve(home, "show", "tt1")

    const channel = await home.channel("tv")

    await server.run(Tv.advanceTo(channel, "tt1:1:2"))
    server.wait({ hours: 1000 })
    await server.run(Upkeep.dropOldRows)
    await home.call("undoTv", { channelId: channel.id })

    expect((await videoIds())[0]).toBe("tt1:1:1")
  })
})
