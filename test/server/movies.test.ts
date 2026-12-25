import { DateTime, Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Movies from "~/server/movies"
import { addMovie, approve, type Home, makeServer, type TestServer } from "./harness"

let server: TestServer
let home: Home

beforeEach(async () => {
  server = makeServer()
  home = await server.household()
})

afterEach(() => server[Symbol.asyncDispose]())

const approveMovies = async (...ids: ReadonlyArray<string>) => {
  const programmes: Array<string> = []

  for (const id of ids) {
    addMovie(server, id, `Movie ${id}`)
    programmes.push(await approve(home, "movie", id))
  }

  return programmes
}

const overview = async () => home.call("getMovieChannel", { channelId: (await home.channel("movie")).id })

const current = async () => (await overview()).rotation[0]

/** Watches movies to their end and answers which they were. */
const watch = async (count: number) => {
  const channel = await home.channel("movie")
  const watched: Array<string> = []

  for (let index = 0; index < count; index += 1) {
    const movie = await current()

    if (!movie) break

    watched.push(movie.imdbId)
    await server.run(Movies.finish(channel, movie))
  }

  return watched
}

describe("the rotation", () => {
  it("is empty without movies", async () => {
    expect((await overview()).rotation).toEqual([])
  })

  it("plays every movie once before any plays again", async () => {
    const ids = ["tt1", "tt2", "tt3", "tt4", "tt5", "tt6", "tt7"]

    await approveMovies(...ids)

    const watched = await watch(21)

    for (const cycle of [0, 7, 14]) expect(watched.slice(cycle, cycle + 7).toSorted()).toEqual(ids)
  })

  it("never plays a movie again within the next two, over many cycles and sizes", async () => {
    await approveMovies("tt1", "tt2", "tt3", "tt4", "tt5")

    const watched = await watch(60)

    expect(watched.every((id, index) => id !== watched[index + 1] && id !== watched[index + 2])).toBe(true)
  })

  it("plays the only movie again", async () => {
    await approveMovies("tt1")

    expect(await watch(3)).toEqual(["tt1", "tt1", "tt1"])
  })

  it("puts a new movie into the cycle that is playing", async () => {
    await approveMovies("tt1", "tt2", "tt3")

    const first = await watch(1)

    await approveMovies("tt4")

    expect([...first, ...(await watch(3))].toSorted()).toEqual(["tt1", "tt2", "tt3", "tt4"])
  })

  it("works again after every movie was removed", async () => {
    const [first = ""] = await approveMovies("tt1")

    await home.call("removeProgramme", { programmeId: first })
    expect(await current()).toBeUndefined()

    await approveMovies("tt2", "tt3", "tt4")
    expect((await watch(3)).toSorted()).toEqual(["tt2", "tt3", "tt4"])
  })

  it("goes on when the movie that is playing is removed", async () => {
    await approveMovies("tt1", "tt2", "tt3")

    const playing = await current()

    await home.call("removeProgramme", { programmeId: playing?.programmeId ?? "" })

    const left = ["tt1", "tt2", "tt3"].filter((id) => id !== playing?.imdbId)

    expect((await watch(2)).toSorted()).toEqual(left)
  })

  it("keeps the current movie on a reset, and plays the others once each after it", async () => {
    await approveMovies("tt1", "tt2", "tt3", "tt4")
    await watch(2)

    const before = await current()

    await home.call("resetMovies", { channelId: (await home.channel("movie")).id })

    expect(await current()).toEqual(before)
    expect((await watch(4)).toSorted()).toEqual(["tt1", "tt2", "tt3", "tt4"])
  })
})

describe("finishing a movie", () => {
  it("counts once, however often the sign-off is asked for", async () => {
    await approveMovies("tt1", "tt2", "tt3")

    const channel = await home.channel("movie")
    const [first, second] = (await overview()).rotation

    if (!first) throw new Error("There is no Current Programme")

    await Promise.all(Array.from({ length: 6 }, () => server.run(Movies.finish(channel, first))))

    expect((await current())?.imdbId).toBe(second?.imdbId)
    expect((await overview()).recentPlayback.map((movie) => movie.imdbId)).toEqual([first.imdbId])
  })

  it("happens by itself once a movie left during its credits has run long enough", async () => {
    await approveMovies("tt1", "tt2")

    const channel = await home.channel("movie")
    const movie = await current()

    if (!movie) throw new Error("There is no Current Programme")

    await server.run(Effect.flatMap(DateTime.now, (startedAt) => Movies.start(channel, movie, { startedAt, runtimeMinutes: 100 })))

    server.wait({ minutes: 89 })
    await server.run(Movies.finishIfWatched(channel))
    expect((await current())?.imdbId).toBe(movie.imdbId)

    server.wait({ minutes: 2 })
    await server.run(Movies.finishIfWatched(channel))
    expect((await current())?.imdbId).not.toBe(movie.imdbId)
  })

  it("does not happen to a movie that never started", async () => {
    await approveMovies("tt1", "tt2")

    const before = await current()

    server.wait({ hours: 200 })
    await server.run(Movies.finishIfWatched(await home.channel("movie")))

    expect(await current()).toEqual(before)
  })
})
