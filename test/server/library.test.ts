import { Option, Schema } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { CallInputs } from "~/domain/calls"
import * as Households from "~/server/households"
import { addMovie, addShow, approve, type Home, makeServer, type TestServer } from "./harness"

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

const video = (id: string, title: string, released = "2020-01-01T00:00:00.000Z") => {
  const [, season, episode] = id.split(":")

  return { id, season: Number(season), episode: Number(episode), title, released }
}

/** A show with a special, an episode that is not out yet, one listed twice, and its episodes out of order. */
const addUntidyShow = () =>
  server.outside.titles.set("tt3", {
    type: "series",
    name: "Gamma",
    videos: [
      video("tt3:2:1", "Third"),
      video("tt3:1:2", "Second"),
      video("tt3:0:1", "Special"),
      video("tt3:1:1", "First"),
      video("tt3:1:2", "Second again"),
      video("tt3:2:2", "Not out", "2999-01-01T00:00:00.000Z"),
    ],
  })

const cinemetaAnswers = (answer: () => Response) => {
  server.outside.intercept = (service) => (service === "cinemeta" ? answer() : undefined)
}

const tvId = async (from: Home = home) => (await from.channel("tv")).id

const library = () => home.call("getLibrary", {})

const videoIds = async (channelId: string, from: Home = home) =>
  (await from.call("getTvChannel", { channelId })).schedule.map((programme) => programme.videoId)

const movieIds = async (channelId: string) => (await home.call("getMovieChannel", { channelId })).rotation.map((movie) => movie.imdbId)

const startsOf = async (programmeId: string, from: Home = home) =>
  new Map((await from.call("getProgramme", { programmeId })).assignments.map((each) => [each.channelId, each.nextVideoId]))

const addChannel = async (type: "tv" | "movie", name = "Second") => (await home.call("createChannel", { type, name })).id

describe("a search", () => {
  it("finds shows and movies, without their episodes", async () => {
    server.outside.titles.clear()
    addShow(server, "tt1", "Alpha", 3)
    addMovie(server, "tt8", "Ocean")

    const found = await home.call("searchTitles", { query: "a & b/c" })

    expect(found).toMatchObject([
      { id: "tt1", type: "show", title: "Alpha", releaseInfo: "2018-2024" },
      { id: "tt8", type: "movie", title: "Ocean", releaseInfo: "2010" },
    ])
    expect(JSON.stringify(found)).not.toContain("tt1:1:1")
    expect(server.outside.asked("cinemeta").toSorted()).toEqual([
      "/catalog/movie/top/search=a%20%26%20b%2Fc.json",
      "/catalog/series/top/search=a%20%26%20b%2Fc.json",
    ])
  })

  it("keeps what tells two titles of one name apart", async () => {
    cinemetaAnswers(() =>
      Response.json({
        metas: [{ id: "tt5", name: "Heidi", poster: "https://images.test/p.jpg", description: "Goats.", year: "1974", genres: ["Family", "Animation"], imdbRating: "8.4" }],
      }),
    )

    expect((await home.call("searchTitles", { query: "heidi" }))[0]).toEqual({
      id: "tt5",
      type: "show",
      title: "Heidi",
      description: "Goats.",
      poster: "https://images.test/p.jpg",
      background: null,
      releaseInfo: "1974",
      genres: ["Family", "Animation"],
      imdbRating: "8.4",
    })
  })

  it("leaves out entries that are no use, and keeps the others", async () => {
    cinemetaAnswers(() => Response.json({ metas: [null, "x", {}, { id: "tt5" }, { id: "kitsu:1", name: "Other" }, { id: "tt6", name: "Good", genres: null }] }))

    expect((await home.call("searchTitles", { query: "good" })).map((title) => title.id)).toEqual(["tt6", "tt6"])
  })

  it.each([500, 404])("says that Cinemeta is not answering (%i)", async (status) => {
    server.outside.broken.set("cinemeta", status)

    expect(await home.refusal("searchTitles", { query: "alpha" })).toBe("Cinemeta is not answering right now. Try again shortly.")
  })
})

describe("a title", () => {
  it("has its regular episodes that are out, once each and in order", async () => {
    addUntidyShow()

    const title = await home.call("getTitle", { type: "show", imdbId: "tt3" })

    expect(title.episodes.map(({ id, title: name }) => [id, name])).toEqual([
      ["tt3:1:1", "First"],
      ["tt3:1:2", "Second"],
      ["tt3:2:1", "Third"],
    ])
  })

  it("has no episodes when it is a movie", async () => {
    expect(await home.call("getTitle", { type: "movie", imdbId: "tt8" })).toMatchObject({ title: "Ocean", runtimeMinutes: 100, episodes: [] })
  })

  it.each([null, [], {}, { meta: null }, { meta: { id: "tt3", name: "" } }, { meta: { id: "tt4", name: "Another title" } }])(
    "is not found when Cinemeta answers %j",
    async (answer) => {
      cinemetaAnswers(() => Response.json(answer))

      expect(await home.refusal("getTitle", { type: "show", imdbId: "tt3" })).toBe("This title was not found.")
      expect(await home.refusal("approve", { type: "show", imdbId: "tt3", placements: [{ channelId: await tvId() }] })).toBe(
        "This programme was not found.",
      )
    },
  )

  it("is not said to be missing when Cinemeta answers with a web page", async () => {
    cinemetaAnswers(() => new Response("<html>"))

    expect(await home.refusal("getTitle", { type: "show", imdbId: "tt3" })).toBe("Cinemeta is not answering right now. Try again shortly.")
  })
})

describe("approving", () => {
  it("starts a show at its first episode, and lists it without its episodes", async () => {
    addUntidyShow()

    const id = await approve(home, "show", "tt3")
    const channel = await home.channel("tv")

    expect(await library()).toEqual([
      {
        id,
        imdbId: "tt3",
        type: "show",
        title: "Gamma",
        poster: null,
        releaseInfo: null,
        imdbRating: null,
        genres: null,
        assignments: [
          {
            programmeId: id,
            channelId: channel.id,
            channelName: channel.name,
            isPaused: false,
            isCurrent: true,
            nextVideoId: "tt3:1:1",
            season: 1,
            episode: 1,
            episodeTitle: "First",
          },
        ],
      },
    ])
    expect(await videoIds(channel.id)).toEqual(["tt3:1:1", "tt3:1:2", "tt3:2:1"])
  })

  it("starts a show without a first episode at the earliest one it has", async () => {
    server.outside.titles.set("tt3", { type: "series", name: "Gamma", videos: [video("tt3:2:5", "Later"), video("tt3:2:4", "Earlier")] })

    const id = await approve(home, "show", "tt3")

    expect((await startsOf(id)).get(await tvId())).toBe("tt3:2:4")
  })

  it("starts a show at another episode on each Channel", async () => {
    const [first, second] = [await tvId(), await addChannel("tv")]

    const { id } = await home.call("approve", {
      type: "show",
      imdbId: "tt1",
      placements: [
        { channelId: first, startingEpisodeId: "tt1:1:2" },
        { channelId: second, startingEpisodeId: "tt1:1:7" },
      ],
    })

    expect((await videoIds(first))[0]).toBe("tt1:1:2")
    expect((await videoIds(second))[0]).toBe("tt1:1:7")
    expect(await startsOf(id)).toEqual(new Map([[first, "tt1:1:2"], [second, "tt1:1:7"]]))
  })

  it.each(["tt3:0:1", "tt3:2:2", "tt3:9:9", "tt1:1:1"])("refuses to start at %s, and stores nothing", async (startingEpisodeId) => {
    addUntidyShow()

    expect(await home.refusal("approve", { type: "show", imdbId: "tt3", placements: [{ channelId: await tvId(), startingEpisodeId }] })).toBe(
      "Choose a starting episode that is out.",
    )
    expect(await library()).toEqual([])
    expect(server.rows("select * from canonical_shows")).toEqual([])
  })

  it("refuses a show that has nothing out yet", async () => {
    server.outside.titles.set("tt3", { type: "series", name: "Gamma", videos: [video("tt3:1:1", "First", "2999-01-01T00:00:00.000Z")] })

    expect(await home.refusal("approve", { type: "show", imdbId: "tt3", placements: [{ channelId: await tvId() }] })).toBe(
      "None of this show's regular episodes are out yet.",
    )
  })

  it("refuses a title it already has, without asking Cinemeta again", async () => {
    await approve(home, "movie", "tt8")

    const asked = server.outside.asked("cinemeta").length
    const placements = [{ channelId: (await home.channel("movie")).id }]

    expect(await home.refusal("approve", { type: "movie", imdbId: "tt8", placements })).toBe("This programme is already in the Approved Library.")
    expect(server.outside.asked("cinemeta")).toHaveLength(asked)
    expect(await library()).toHaveLength(1)
  })

  it("adds a title once when it is approved twice at the same time", async () => {
    const results = await Promise.allSettled([approve(home, "show", "tt1"), approve(home, "show", "tt1")])

    const refused = results.flatMap((result) => (result.status === "rejected" ? [String(result.reason)] : []))

    expect(refused).toEqual([expect.stringContaining("This programme is already in the Approved Library.")])
    expect(await library()).toHaveLength(1)
    expect(await videoIds(await tvId())).toHaveLength(20)
  })

  it("refuses a Channel of the other type, or of another Household", async () => {
    const other = await server.household()
    const refusal = (type: "show" | "movie", imdbId: string, channelId: string) => home.refusal("approve", { type, imdbId, placements: [{ channelId }] })

    expect(await refusal("show", "tt1", (await home.channel("movie")).id)).toBe("Choose TV Channels of this Household.")
    expect(await refusal("movie", "tt8", await tvId())).toBe("Choose Movie Channels of this Household.")
    expect(await refusal("show", "tt1", await tvId(other))).toBe("Choose TV Channels of this Household.")
    expect(server.rows("select * from approved_programmes")).toEqual([])
  })
})

describe("a programme of the library", () => {
  it("is shown from what is stored, with Cinemeta down", async () => {
    const programmeId = await approve(home, "show", "tt1")

    server.outside.broken.set("cinemeta", 500)

    const { title, episodes } = await home.call("getProgramme", { programmeId })

    expect(title).toBe("Alpha")
    expect(episodes).toHaveLength(30)
    expect(episodes[1]).toMatchObject({ id: "tt1:1:2", season: 1, episode: 2, title: "Alpha 2" })
  })

  it("is not listed or counted when it is on no Channel", async () => {
    await approve(home, "show", "tt1")
    server.exec("delete from channel_assignments")

    expect(await library()).toEqual([])
    expect((await home.call("getOverview", {})).approved).toEqual({ shows: 0, movies: 0 })
  })

  it("is unknown to another Household", async () => {
    const other = await server.household()
    const programmeId = await approve(home, "show", "tt1")
    const message = "This programme was not found."

    expect(await other.call("getLibrary", {})).toEqual([])
    expect(await other.refusal("getProgramme", { programmeId })).toBe(message)
    expect(await other.refusal("removeProgramme", { programmeId })).toBe(message)
    expect(await other.refusal("setPlacements", { programmeId, placements: [] })).toBe(message)
    expect(await other.refusal("setPlacements", { programmeId, placements: [{ channelId: await tvId(other) }] })).toBe(message)
    expect(await library()).toHaveLength(1)
  })

  it("shares its episodes with other Households, and stays when one of them is deleted", async () => {
    const other = await server.household()

    await approve(home, "show", "tt1")

    const { id } = await other.call("approve", { type: "show", imdbId: "tt1", placements: [{ channelId: await tvId(other), startingEpisodeId: "tt1:1:2" }] })
    const before = await videoIds(await tvId(other), other)

    expect(server.rows("select count(*) as count from canonical_shows")).toEqual([{ count: 1 }])
    expect(server.rows("select count(*) as count from canonical_show_episodes")).toEqual([{ count: 30 }])

    await server.run(Households.remove(home))

    expect((await other.call("getProgramme", { programmeId: id })).episodes).toHaveLength(30)
    expect(await videoIds(await tvId(other), other)).toEqual(before)
  })
})

describe("choosing the Channels of a programme", () => {
  let programmeId: string
  let first: string
  let second: string

  const place = (...placements: ReadonlyArray<{ readonly channelId: string; readonly startingEpisodeId?: string }>) =>
    home.call("setPlacements", { programmeId, placements })

  beforeEach(async () => {
    programmeId = await approve(home, "show", "tt1")
    first = await tvId()
    second = await addChannel("tv")
  })

  it("adds one without moving the others", async () => {
    await home.call("setShowProgress", { channelId: first, programmeId, videoId: "tt1:1:9" })
    await place({ channelId: first, startingEpisodeId: "tt1:1:1" }, { channelId: second, startingEpisodeId: "tt1:1:4" })

    expect(await startsOf(programmeId)).toEqual(new Map([[first, "tt1:1:9"], [second, "tt1:1:4"]]))
    expect((await videoIds(second))[0]).toBe("tt1:1:4")
  })

  it("takes it off one, where it no longer plays, and can put it back", async () => {
    await place({ channelId: first }, { channelId: second })
    expect((await home.ask(`play/series/${second}/tt1:1:1`, { method: "HEAD" })).status).toBe(200)

    await place({ channelId: first })

    expect(await videoIds(second)).toEqual([])
    expect((await home.ask(`play/series/${second}/tt1:1:1`, { method: "HEAD" })).status).toBe(404)
    expect(await videoIds(first)).toHaveLength(20)

    await place({ channelId: first }, { channelId: second, startingEpisodeId: "tt1:1:2" })

    expect((await videoIds(second))[0]).toBe("tt1:1:2")
  })

  it("shares a Channel with the show that is on it, and leaves it whole", async () => {
    await approve(home, "show", "tt2", [second])

    const [playing] = await videoIds(second)
    const shows = async () => new Set((await videoIds(second)).map((id) => id.split(":")[0]))

    await place({ channelId: first }, { channelId: second })

    expect((await videoIds(second))[0]).toBe(playing)
    expect(await shows()).toEqual(new Set(["tt1", "tt2"]))

    await place({ channelId: first })

    expect(await videoIds(second)).toEqual(Array.from({ length: 20 }, (_, index) => `tt2:1:${index + 1}`))
  })

  it("takes it out of the library when it is on none", async () => {
    await place()

    expect(await library()).toEqual([])
    expect(server.rows("select * from approved_programmes")).toEqual([])
    expect(await videoIds(first)).toEqual([])
  })

  it("changes nothing when they are the same", async () => {
    const state = () => [server.rows("select * from channel_state"), server.rows("select * from channel_schedule"), server.rows("select * from channel_assignments")]
    const before = state()

    await place({ channelId: first, startingEpisodeId: "tt1:1:8" })

    expect(state()).toEqual(before)
  })

  it("refuses an episode that is not out and a Channel for movies, and changes nothing", async () => {
    const refusal = (channelId: string, startingEpisodeId?: string) =>
      home.refusal("setPlacements", { programmeId, placements: [{ channelId, startingEpisodeId }] })

    expect(await refusal(second, "tt1:9:9")).toBe("Choose a starting episode that is out.")
    expect(await refusal((await home.channel("movie")).id)).toBe("Choose TV Channels of this Household.")
    expect(await startsOf(programmeId)).toEqual(new Map([[first, "tt1:1:1"]]))
  })

  it("moves a movie from one Channel to another", async () => {
    const movie = await approve(home, "movie", "tt8")
    const comedy = await addChannel("movie", "Comedy")
    const main = (await home.channel("movie")).id

    await home.call("setPlacements", { programmeId: movie, placements: [{ channelId: comedy }] })

    expect(await movieIds(main)).toEqual([])
    expect(await movieIds(comedy)).toEqual(["tt8"])
    expect((await home.ask(`play/movie/${main}/tt8`)).status).toBe(404)
  })
})

describe("removing", () => {
  it("a show that is playing leaves the other one, and no gaps", async () => {
    const programmes = new Map([["tt1", await approve(home, "show", "tt1")], ["tt2", await approve(home, "show", "tt2")]])
    const channelId = await tvId()
    const [playing = ""] = await videoIds(channelId)
    const [show = ""] = playing.split(":")

    await home.call("removeProgramme", { programmeId: programmes.get(show) ?? "" })

    const { schedule } = await home.call("getTvChannel", { channelId })
    const start = schedule[0]?.position ?? 0

    expect(schedule).toHaveLength(20)
    expect(schedule.some((programme) => programme.imdbId === show)).toBe(false)
    expect(schedule.map((programme) => programme.episode)).toEqual(schedule.map((_, index) => index + 1))
    expect(schedule.map((programme) => programme.position)).toEqual(schedule.map((_, index) => start + index))
  })

  it("the only show leaves the Channel empty, and another can be added", async () => {
    await home.call("removeProgramme", { programmeId: await approve(home, "show", "tt1") })

    const channelId = await tvId()

    expect(await videoIds(channelId)).toEqual([])
    expect(server.rows("select * from channel_schedule")).toEqual([])

    await approve(home, "show", "tt2")
    expect((await videoIds(channelId))[0]).toBe("tt2:1:1")
  })

  it("the only movie leaves nothing of the rotation", async () => {
    await home.call("removeProgramme", { programmeId: await approve(home, "movie", "tt8") })

    expect(await movieIds((await home.channel("movie")).id)).toEqual([])
    expect(server.rows("select * from movie_channel_state")).toEqual([])
    expect(server.rows("select * from movie_rotation")).toEqual([])
  })

  it("lets a title be approved again, from its first episode", async () => {
    const programmeId = await approve(home, "show", "tt1")

    await home.call("setShowProgress", { channelId: await tvId(), programmeId, videoId: "tt1:1:9" })
    await home.call("removeProgramme", { programmeId })
    await approve(home, "show", "tt1")

    expect((await videoIds(await tvId()))[0]).toBe("tt1:1:1")
  })
})

describe("what the Parent Page may send", () => {
  const accepts = <S extends Schema.Decoder<unknown>>(input: S, value: Readonly<Record<string, string | ReadonlyArray<object>>>) =>
    Option.isSome(Schema.decodeUnknownOption(input)({ secret: "secret", ...value }))

  it.each(["a", "  a  ", "x".repeat(101), ""])("is no search for %j", (query) => {
    expect(accepts(CallInputs.searchTitles, { query })).toBe(false)
  })

  it("is a search with spaces around it, which are left out", () => {
    expect(Schema.decodeUnknownSync(CallInputs.searchTitles)({ secret: "secret", query: "  up  " }).query).toBe("up")
  })

  it.each(["1", "tt", "tt1/../../x", "tt1.json", ""])("is no title with the id %j", (imdbId) => {
    expect(accepts(CallInputs.getTitle, { type: "show", imdbId })).toBe(false)
  })

  it("is at least one Channel, and a real episode when one is given", () => {
    const approval = (placements: ReadonlyArray<object>) => accepts(CallInputs.approve, { type: "show", imdbId: "tt1", placements })

    expect(approval([{ channelId: "a" }])).toBe(true)
    expect(approval([])).toBe(false)
    expect(approval([{ channelId: "a", startingEpisodeId: "" }])).toBe(false)
  })
})
