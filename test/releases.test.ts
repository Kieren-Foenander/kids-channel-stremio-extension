import { describe, expect, it } from "vitest"
import { fileFor, isRelease, namesEpisode, namesMovie, releaseYear, type Wanted } from "~/domain/releases"

const episode = (title: string, season: number, number: number): Wanted => ({
  programmeId: "p",
  type: "show",
  imdbId: "tt1",
  title,
  year: 2018,
  episode: { season, episode: number },
})

const movie = (title: string, year: number | null): Wanted => ({ programmeId: "p", type: "movie", imdbId: "tt1", title, year, episode: null })

const files = (...paths: ReadonlyArray<string>) => paths.map((path, id) => ({ id, path, bytes: 1_000 + id }))

describe("recognising an episode", () => {
  it.each([
    ["Bluey.S01E05.1080p.mkv", true],
    ["Bluey 1x05.mkv", true],
    ["Bluey.S01E15.mkv", false],
    ["Bluey.S11E05.mkv", false],
    ["Bluey.S02E05.mkv", false],
  ])("%s", (name, isIt) => {
    expect(namesEpisode(name, { season: 1, episode: 5 })).toBe(isIt)
  })

  it("does not mind how a title is punctuated", () => {
    expect(isRelease("Bobs.Burgers.S01E01.1080p", episode("Bob's Burgers", 1, 1))).toBe(true)
    expect(isRelease("Pokemon.S01E01.1080p", episode("Pokémon", 1, 1))).toBe(true)
    expect(isRelease("Other.Show.S01E01.1080p", episode("Bob's Burgers", 1, 1))).toBe(false)
  })

  it("goes by the name of the file, not of a folder that covers a range", () => {
    const pack = files("Show S01E01-E26/Show S01E01.mkv", "Show S01E01-E26/Show S01E14.mkv")

    expect(fileFor(pack, episode("Show", 1, 1))?.id).toBe(0)
    expect(fileFor(pack, episode("Show", 1, 14))?.id).toBe(1)
    expect(fileFor(pack, episode("Show", 1, 2))).toBeUndefined()
  })
})

describe("recognising a movie", () => {
  it.each([
    ["Toy Story (1995) 1080p", true],
    ["Toy.Story.1080p.BluRay", true],
    ["01 - Toy Story", true],
    ["Toy Story 2 (1999)", false],
    ["Toy Story of Terror", false],
  ])("%s", (name, isIt) => {
    expect(namesMovie(name, "Toy Story", 1995)).toBe(isIt)
  })

  it("picks the film out of a collection, and none when it cannot tell", () => {
    const collection = files("Toy Story Collection/01 - Toy Story.mkv", "Toy Story Collection/02 - Toy Story 2.mkv", "Toy Story Collection/readme.txt")

    expect(fileFor(collection, movie("Toy Story", 1995))?.id).toBe(0)
    expect(fileFor(collection, movie("Toy Story 2", 1999))?.id).toBe(1)
    expect(fileFor(files("Pack/a.mkv", "Pack/b.mkv"), movie("Toy Story", 1995))).toBeUndefined()
    expect(fileFor(files("Pack/a.mkv"), movie("Toy Story", 1995))?.id).toBe(0)
  })
})

describe("the year of a title", () => {
  it.each([
    ["2010", 2010],
    ["2018-2024", 2018],
    ["2018–", 2018],
    [null, null],
  ])("%s", (info, year) => {
    expect(releaseYear(info)).toBe(year)
  })
})
