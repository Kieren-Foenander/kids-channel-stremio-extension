import { describe, expect, it } from "vitest"
import { counted, episodeChoice, episodeCode, episodeLabel, programmeDetails, titleDetails } from "~/lib/format"
import { installationLinks } from "~/lib/installation"
import { preparationCounts, preparationItemLabel, preparationLabel } from "~/lib/preparation"
import { themeFrom } from "~/lib/theme"

/** What the pages write from what they are given. */

describe("programmes", () => {
  it("are named by season and episode", () => {
    expect(episodeCode({ season: 1, episode: 12 })).toBe("S01E12")
    expect(episodeLabel({ season: 2, episode: 3, episodeTitle: "Camping" })).toBe("S02E03 — Camping")
    expect(episodeChoice({ episode: 3, title: "Camping", released: "2020-03-01T23:00:00.000Z" })).toBe("E03 — Camping — 1 Mar 2020")
  })

  it("are described by what is known of them", () => {
    expect(titleDetails({ releaseInfo: "2018–", genres: ["Animation", "Family", "Comedy"], imdbRating: "9.3" })).toBe(
      "2018– · Animation, Family · IMDb 9.3",
    )
    expect(programmeDetails({ releaseInfo: null, genres: null, imdbRating: "9.3" })).toBe("IMDb 9.3")
    expect(titleDetails({ releaseInfo: null, genres: [], imdbRating: null })).toBe("")
  })

  it("are counted", () => {
    expect([0, 1, 2].map((count) => counted(count, "movie"))).toEqual(["0 movies", "1 movie", "2 movies"])
  })
})

describe("installationLinks", () => {
  it("opens the same manifest in Stremio, from a secure address or not", () => {
    expect(installationLinks("https://kids.test", "s")).toEqual({
      manifest: "https://kids.test/addons/s/manifest.json",
      install: "stremio://kids.test/addons/s/manifest.json",
      parentPage: "https://kids.test/households/s",
    })
    expect(installationLinks("http://localhost:1337", "s").install).toBe("stremio://localhost:1337/addons/s/manifest.json")
  })
})

describe("a Preparation Run", () => {
  const items = (...statuses: ReadonlyArray<string>) => statuses.map((status) => ({ status }))

  it("is summed up in a word", () => {
    expect(preparationLabel({ isActive: true, items: items("ready") })).toBe("Preparing")
    expect(preparationLabel({ isActive: false, items: items("ready", "ready") })).toBe("Up to date")
    expect(preparationLabel({ isActive: false, items: items("ready", "cancelled") })).toBe("Refreshing")
    expect(preparationLabel({ isActive: false, items: items("ready", "unavailable") })).toBe("Retry pending")
  })

  it("is counted by how its programmes are doing", () => {
    expect(preparationCounts(items("queued", "trying", "ready", "downloading", "unavailable"))).toEqual({
      ready: 1,
      downloading: 1,
      trying: 2,
      unavailable: 1,
    })
    expect(preparationItemLabel({ status: "cancelled" })).toBe("Stopped")
  })
})

describe("themeFrom", () => {
  it("follows the system unless light or dark was chosen", () => {
    expect(["dark", "light", "system", "blue", null].map(themeFrom)).toEqual(["dark", "light", "system", "system", "system"])
  })
})
