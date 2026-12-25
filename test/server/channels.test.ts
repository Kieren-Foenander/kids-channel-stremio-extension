import { Option, Schema } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { CallInputs } from "~/domain/calls"
import * as Movies from "~/server/movies"
import * as Tv from "~/server/tv"
import * as Upkeep from "~/server/upkeep"
import { addMovie, addShow, addSource, approve, type Home, makeServer, type TestServer } from "./harness"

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

const add = (type: "tv" | "movie", name: string) => home.call("createChannel", { type, name })

const names = async (from: Home = home) => (await from.call("listChannels", {})).map((channel) => channel.name)

const tv = async () => home.call("getTvChannel", { channelId: (await home.channel("tv")).id })

const videoIds = async () => (await tv()).schedule.map((programme) => programme.videoId)

const watch = async (videoId: string | undefined) => server.run(Tv.advanceTo(await home.channel("tv"), videoId ?? ""))

const nextOf = async (programmeId: string) => (await home.call("getProgramme", { programmeId })).assignments[0]?.nextVideoId

const catalog = async (path: string) =>
  (await (await home.ask(`catalog/${path}.json`)).json<{ metas: ReadonlyArray<{ readonly name: string }> }>()).metas.map((each) => each.name)

describe("a Household's Channels", () => {
  it("are one of each type at first", async () => {
    expect(await home.call("listChannels", {})).toMatchObject([
      { type: "tv", name: "TV Channel", isDefault: true },
      { type: "movie", name: "Movie Channel", isDefault: true },
    ])
  })

  it("may have the same name, up to five of a type", async () => {
    for (let index = 0; index < 4; index += 1) await add("tv", "Same name")

    expect(await home.refusal("createChannel", { type: "tv", name: "Sixth" })).toBe("A Household can have 5 TV Channels.")

    await add("movie", "Comedy")
    expect(await names()).toEqual(["TV Channel", "Same name", "Same name", "Same name", "Same name", "Movie Channel", "Comedy"])
    expect(await names(await server.household())).toEqual(["TV Channel", "Movie Channel"])
  })

  it("are never more than five, however many are added at once", async () => {
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, index) => add("movie", `Channel ${index}`)))

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(4)
    expect((await home.call("listChannels", {})).filter((channel) => channel.type === "movie")).toHaveLength(5)
  })

  it("make room for another when one is deleted", async () => {
    for (let index = 0; index < 4; index += 1) await add("tv", "Same name")

    await home.call("deleteChannel", { channelId: (await home.channel("tv")).id })
    await add("tv", "New")

    expect(await names()).toContain("New")
  })

  it("have a name of up to 40 characters, without spaces around it", () => {
    const decode = (name: string) => Schema.decodeUnknownOption(CallInputs.createChannel)({ secret: "secret", type: "tv", name })

    expect(Option.getOrNull(decode("  Bedtime "))?.name).toBe("Bedtime")
    expect(Option.isSome(decode("x".repeat(40)))).toBe(true)
    expect(Option.isNone(decode("x".repeat(41)))).toBe(true)
    expect(Option.isNone(decode("   "))).toBe(true)
  })

  it("are not found as the other type, or from another Household", async () => {
    const other = await server.household()
    const [tvId, movieId] = [(await home.channel("tv")).id, (await home.channel("movie")).id]
    const message = "This Channel was not found."

    expect(await home.refusal("getTvChannel", { channelId: movieId })).toBe(message)
    expect(await home.refusal("getMovieChannel", { channelId: tvId })).toBe(message)
    expect(await other.refusal("getTvChannel", { channelId: tvId })).toBe(message)
    expect(await other.refusal("regenerateTv", { channelId: tvId })).toBe(message)
    expect(await other.refusal("resetMovies", { channelId: movieId })).toBe(message)
    expect(await other.refusal("getChannelProgrammes", { channelId: tvId })).toBe(message)
    expect(await other.refusal("renameChannel", { channelId: tvId, name: "Mine" })).toBe(message)
    expect(await other.refusal("deleteChannel", { channelId: tvId })).toBe(message)
    expect(await names()).toEqual(["TV Channel", "Movie Channel"])
  })
})

describe("renaming a Channel", () => {
  it("shows in Stremio, under the same id", async () => {
    const { id } = await add("movie", "Comedy")

    await home.call("renameChannel", { channelId: id, name: "Funny" })
    await home.call("renameChannel", { channelId: (await home.channel("tv")).id, name: "Bedtime" })

    expect(await catalog("movie/kids-movie-channel")).toEqual(["Movie Channel", "Funny"])
    expect(await catalog("series/kids-tv-channel")).toEqual(["Bedtime"])
    expect((await home.call("listChannels", {})).at(-1)?.id).toBe(id)
  })
})

describe("deleting a Channel", () => {
  it("says first which programmes leave the library with it, and keeps the others", async () => {
    const second = await add("tv", "Second")
    const shared = await approve(home, "show", "tt1", [(await home.channel("tv")).id, second.id])
    const only = await approve(home, "show", "tt2", [second.id])
    const before = await videoIds()

    expect(await home.call("getChannelProgrammes", { channelId: second.id })).toEqual([
      { id: shared, type: "show", title: "Alpha", isOnlyHere: false },
      { id: only, type: "show", title: "Beta", isOnlyHere: true },
    ])

    await home.call("deleteChannel", { channelId: second.id })

    expect((await home.call("getLibrary", {})).map((programme) => programme.id)).toEqual([shared])
    expect(await videoIds()).toEqual(before)
    expect(server.rows(`select * from channel_schedule where channel_id = '${second.id}'`)).toEqual([])
    expect((await home.ask(`play/series/${second.id}/tt2:1:1`)).status).toBe(404)
    expect(await catalog("series/kids-tv-channel")).toEqual(["TV Channel"])
  })

  it("takes our torrents for it out of TorBox, but not one another Channel's show uses", async () => {
    const second = await add("tv", "Second")

    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2", [second.id])

    const kept = addSource(server, "tt1:1:1")

    addSource(server, "tt2:1:1")
    await home.call("connectTorBox", { token: "a token" })
    await home.ask(`play/series/${(await home.channel("tv")).id}/tt1:1:1`)
    await home.ask(`play/series/${second.id}/tt2:1:1`)
    expect(server.outside.torrents).toHaveLength(2)

    await home.call("deleteChannel", { channelId: second.id })

    expect(server.outside.torrents.map((torrent) => torrent.source)).toEqual([kept])
  })
})

describe("the overview", () => {
  it("counts the library, and has what each Channel plays and the two programmes after it", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")
    await approve(home, "movie", "tt8")
    await add("tv", "Empty")

    const [first, second, third] = await videoIds()
    const { approved, tv: channels, movies } = await home.call("getOverview", {})

    expect(approved).toEqual({ shows: 2, movies: 1 })
    expect(channels.map(({ name, schedule }) => [name, schedule.map((programme) => programme.videoId)])).toEqual([
      ["TV Channel", [first, second, third]],
      ["Empty", []],
    ])
    expect(movies).toMatchObject([{ name: "Movie Channel", current: { imdbId: "tt8", title: "Ocean" } }])
  })

  it("moves nothing by being read, and has nothing of another Household", async () => {
    const other = await server.household()

    await approve(home, "show", "tt1")
    await home.call("getOverview", {})

    const stored = server.rows("select * from channel_state")

    await home.call("getOverview", {})

    expect(server.rows("select * from channel_state")).toEqual(stored)
    expect(await other.call("getOverview", {})).toMatchObject({ approved: { shows: 0, movies: 0 }, tv: [{ schedule: [] }], movies: [{ current: null }] })
  })
})

describe("what the Parent sees of a TV Channel", () => {
  it("is what played, once it has moved on", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    const [first, second] = (await tv()).schedule

    expect(await tv()).toMatchObject({ recentPlayback: [], canUndo: false })
    await watch(second?.videoId)

    const after = await tv()

    expect(after.recentPlayback).toMatchObject([{ title: first?.title, videoId: first?.videoId, episode: 1 }])
    expect(after.canUndo).toBe(true)
  })

  it("lets a show that has ended start again", async () => {
    addShow(server, "tt3", "Short", 2)

    const short = await approve(home, "show", "tt3")

    await approve(home, "show", "tt1")

    const before = await videoIds()

    await watch(before[before.indexOf("tt3:1:2") + 1])

    expect(await nextOf(short)).toBeNull()
    expect((await videoIds()).some((id) => id.startsWith("tt3:"))).toBe(false)

    await home.call("setShowProgress", { channelId: (await home.channel("tv")).id, programmeId: short, videoId: "tt3:1:1" })

    const after = await videoIds()

    expect(after.slice(1)).toContain("tt3:1:1")
    expect(after.indexOf("tt3:1:2")).toBeGreaterThan(after.indexOf("tt3:1:1"))
  })

  it("keeps a correction made to another show since, when the advance before it is undone", async () => {
    const programmes = new Map([["tt1", await approve(home, "show", "tt1")], ["tt2", await approve(home, "show", "tt2")]])
    const [first = "", second] = await videoIds()
    const other = first.startsWith("tt1:") ? "tt2" : "tt1"
    const channelId = (await home.channel("tv")).id

    await watch(second)
    await home.call("setShowProgress", { channelId, programmeId: programmes.get(other) ?? "", videoId: `${other}:1:6` })
    await home.call("undoTv", { channelId })

    expect((await videoIds())[0]).toBe(first)
    expect(await nextOf(programmes.get(other) ?? "")).toBe(`${other}:1:6`)
    expect(await home.refusal("undoTv", { channelId })).toBe("An advance to undo was not found.")
  })

  it("keeps a correction made to the show that is undone, and still goes back to its programme", async () => {
    const programmeId = await approve(home, "show", "tt1")
    const channelId = (await home.channel("tv")).id

    await watch("tt1:1:2")
    await home.call("setShowProgress", { channelId, programmeId, videoId: "tt1:1:6" })
    await home.call("undoTv", { channelId })

    expect((await videoIds()).slice(0, 2)).toEqual(["tt1:1:1", "tt1:1:6"])
    expect(await nextOf(programmeId)).toBe("tt1:1:6")
  })
})

describe("what the Parent sees of a Movie Channel", () => {
  it("is what played, also when the movie has left the library", async () => {
    await approve(home, "movie", "tt8")
    await approve(home, "movie", "tt9")

    const channel = await home.channel("movie")
    const overview = () => home.call("getMovieChannel", { channelId: channel.id })
    const [playing] = (await overview()).rotation

    if (!playing) throw new Error("Nothing is playing")

    await server.run(Movies.finish(channel, playing))
    expect((await overview()).recentPlayback).toMatchObject([{ title: playing.title, imdbId: playing.imdbId }])

    const watched = (await home.call("getLibrary", {})).find((programme) => programme.imdbId === playing.imdbId)

    await home.call("removeProgramme", { programmeId: watched?.id ?? "" })
    expect((await overview()).recentPlayback).toMatchObject([{ title: playing.title }])
  })
})

describe("a Movie Channel", () => {
  const movies = async () => (await home.call("getMovieChannel", { channelId: (await home.channel("movie")).id })).rotation

  it("counts a movie from when it first played, not from a check of the address or a seek", async () => {
    await approve(home, "movie", "tt8")
    await approve(home, "movie", "tt9")
    addSource(server, "tt8")
    addSource(server, "tt9")
    await home.call("connectTorBox", { token: "a token" })

    const [playing] = await movies()
    const address = `play/movie/${(await home.channel("movie")).id}/${playing?.imdbId}`

    await home.ask(address, { method: "HEAD" })
    server.wait({ minutes: 95 })
    await home.ask("meta/movie/kids-channels%3Amovie.json")
    expect((await movies())[0]).toEqual(playing)

    expect((await home.ask(address)).status).toBe(302)
    server.wait({ minutes: 60 })
    expect((await home.ask(address)).status).toBe(302)
    server.wait({ minutes: 35 })
    await home.ask("meta/movie/kids-channels%3Amovie.json")
    expect((await movies())[0]?.imdbId).not.toBe(playing?.imdbId)
  })

  it("neither loses nor repeats a movie when it is reset while one ends", async () => {
    for (let index = 0; index < 5; index += 1) {
      addMovie(server, `tt7${index}`, `Movie ${index}`)
      await approve(home, "movie", `tt7${index}`)
    }

    const channel = await home.channel("movie")
    const [playing] = await movies()

    if (!playing) throw new Error("Nothing is playing")

    await Promise.all([home.call("resetMovies", { channelId: channel.id }), server.run(Movies.finish(channel, playing))])

    const left = (await movies()).map((movie) => movie.imdbId)

    expect(new Set(left).size).toBe(left.length)
    expect(left[0]).not.toBe(playing.imdbId)
    expect(new Set([...left, playing.imdbId]).size).toBe(5)
    expect(server.rows("select * from movie_playback_history")).toHaveLength(1)
  })
})

describe("the daily clean-up", () => {
  it("keeps the last ten programmes a TV Channel played, and what can be undone", async () => {
    await approve(home, "show", "tt1")

    for (let episode = 2; episode <= 14; episode += 1) {
      server.wait({ minutes: 20 })
      await watch(`tt1:1:${episode}`)
    }

    const before = await tv()

    await server.run(Upkeep.dropOldRows)

    expect(server.rows("select previous_video_id as id from tv_advancement_history order by advanced_at desc").map((row) => row["id"])).toEqual(
      Array.from({ length: 10 }, (_, index) => `tt1:1:${13 - index}`),
    )
    expect(await tv()).toEqual(before)

    await home.call("undoTv", { channelId: (await home.channel("tv")).id })
    expect((await videoIds())[0]).toBe("tt1:1:13")
  })

  it("keeps an old advance that can still be undone, and drops one that was", async () => {
    await approve(home, "show", "tt1")
    await watch("tt1:1:2")

    // Later rows of the same Channel that lead somewhere else, so the real one is the eleventh.
    server.exec(`
      insert into tv_advancement_history
      select 'later-' || value, household_id, channel_id, 900 + value, 901 + value, previous_programme_id, previous_video_id,
        target_programme_id, target_video_id, progress_before_json, progress_after_json, '2999-01-0' || (value % 9 + 1), null, null
      from tv_advancement_history, json_each('[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]')
    `)

    const real = () => server.rows("select * from tv_advancement_history where id not like 'later-%'")

    await server.run(Upkeep.dropOldRows)
    expect(real()).toHaveLength(1)

    await home.call("undoTv", { channelId: (await home.channel("tv")).id })
    await server.run(Upkeep.dropOldRows)
    expect(real()).toEqual([])
  })

  it("keeps the last ten movies a Channel played, and only the cycle it is in", async () => {
    await approve(home, "movie", "tt8")
    await approve(home, "movie", "tt9")

    const channel = await home.channel("movie")
    const overview = () => home.call("getMovieChannel", { channelId: channel.id })

    for (let index = 0; index < 13; index += 1) {
      const [playing] = (await overview()).rotation

      server.wait({ hours: 2 })

      if (playing) await server.run(Movies.finish(channel, playing))
    }

    const before = await overview()

    await server.run(Upkeep.dropOldRows)

    expect(server.rows("select * from movie_playback_history")).toHaveLength(10)
    expect(server.rows("select distinct cycle from movie_rotation")).toEqual([{ cycle: before.rotation[0]?.cycle }])
    expect(await overview()).toEqual(before)
  })

  it("forgets that an episode had no source once it may be tried again", async () => {
    await approve(home, "show", "tt1")
    await approve(home, "show", "tt2")

    const [first = ""] = await videoIds()

    await server.run(Tv.defer(await home.channel("tv"), first))
    await server.run(Upkeep.dropOldRows)
    expect(server.rows("select video_id from unavailable_episodes")).toEqual([{ video_id: first }])

    server.wait({ hours: 24 * 8 })
    await server.run(Upkeep.dropOldRows)
    expect(server.rows("select video_id from unavailable_episodes")).toEqual([])
  })
})
