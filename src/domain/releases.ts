import type { ProgrammeType } from "./content"

/**
 * Reads torrent release names: whether one is the programme that was asked for, how good it is, and
 * which file inside it to play. A wrong answer here puts the wrong film in front of a child, so
 * anything unclear is refused.
 */

/** What a stream is wanted for. */
export interface Wanted {
  readonly programmeId: string
  readonly type: ProgrammeType
  readonly imdbId: string
  readonly title: string
  readonly year: number | null
  /** Null for a movie. */
  readonly episode: { readonly season: number; readonly episode: number } | null
}

export interface Candidate {
  readonly infoHash: string
  readonly magnet: string
  readonly title: string
  readonly quality: Quality
  readonly seeders: number
  /** Its place in the search results it came from. */
  readonly rank: number
}

export interface TorrentFile {
  readonly id: number
  readonly path: string
  readonly bytes: number
}

/** Best first. A 2160p file is often too much for a television stick, so 1080p leads. */
const QUALITIES = ["1080p", "2160p", "720p", "SD", "Unknown quality"] as const

export type Quality = (typeof QUALITIES)[number]

const qualityOf = (text: string): Quality | null => {
  if (/\b(2160p|4k|uhd)\b/i.test(text)) return "2160p"

  if (/\b1080[pi]\b/i.test(text)) return "1080p"

  if (/\b720[pi]\b/i.test(text)) return "720p"

  return /\b(480[pi]|576[pi]|sd)\b/i.test(text) ? "SD" : null
}

export const qualityFrom = (title: string, supplied = ""): Quality => qualityOf(supplied) ?? qualityOf(title) ?? "Unknown quality"

export const releaseYear = (value: string | null): number | null => {
  const year = value?.match(/\b(?:19|20)\d{2}\b/)?.[0]

  return year === undefined ? null : Number(year)
}

/** Lower-case words only, with accents and apostrophes dropped: "A Bug's Life" is "a bugs life". */
export const normalizedName = (value: string): string =>
  value
    .normalize("NFD")
    .replaceAll(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim()

export const namesEpisode = (name: string, { season, episode }: { readonly season: number; readonly episode: number }): boolean =>
  new RegExp(`(?:^|[^a-z0-9])(?:s0*${season}[ ._-]*e0*${episode}|0*${season}x0*${episode})(?:[^0-9]|$)`, "i").test(name)

/** A release named for a whole season, with no single episode in its name. */
const isSeasonPack = (name: string, season: number) =>
  new RegExp(`(?:^|[^a-z0-9])(?:s0*${season}|season[ ._-]*0*${season})(?:[^a-z0-9]|$)`, "i").test(name) &&
  !/(?:^|[^a-z0-9])(?:s\d+[ ._-]*e\d+|\d{1,2}x\d{1,3})(?:[^a-z0-9]|$)|\bepisodes?\b/i.test(name)

const SEASON_MARKER = /(?:^|[^a-z0-9])(?:s\d+|\d{1,2}x\d{1,3}(?=[^a-z0-9]|$)|season[ ._-]*\d+)/i

/** Whether a search result is the show, by its exact title and any year it gives. Its files are still checked for the episode. */
const releasesShow = (name: string, wanted: Wanted, episode: NonNullable<Wanted["episode"]>) => {
  const release = name.replace(/^(?:\[[^\]\r\n]+\][ ._-]*)+/, "")
  const marker = SEASON_MARKER.exec(release)
  const title = normalizedName(wanted.title)

  if (!marker || title === "") return false

  const named = normalizedName(release.slice(0, marker.index))

  if (!named.startsWith(title)) return false

  const rest = named.slice(title.length).trim()
  const isOtherYear = wanted.year !== null && rest !== String(wanted.year)

  if (rest !== "" && (!/^(?:19|20)\d{2}$/.test(rest) || isOtherYear)) return false

  return namesEpisode(release, episode) || isSeasonPack(release, episode.season)
}

/** Whether a search result by name alone is the programme. */
export const isRelease = (name: string, wanted: Wanted): boolean => {
  if (wanted.episode) return releasesShow(name, wanted, wanted.episode)

  const title = normalizedName(wanted.title)
  const hasYear = wanted.year === null || new RegExp(`(?:^|\\D)${wanted.year}(?:\\D|$)`).test(name)

  return title !== "" && normalizedName(name).includes(title) && hasYear
}

/** One entry for each torrent, best first. */
export const rankCandidates = (candidates: ReadonlyArray<Candidate>): ReadonlyArray<Candidate> => {
  const byHash = new Map<string, Candidate>()

  for (const found of candidates) {
    const known = byHash.get(found.infoHash)

    byHash.set(
      found.infoHash,
      known
        ? {
            infoHash: known.infoHash,
            // The longer magnet carries more trackers, and the longer title says more.
            magnet: known.magnet.length >= found.magnet.length ? known.magnet : found.magnet,
            title: known.title.length >= found.title.length ? known.title : found.title,
            quality: QUALITIES.indexOf(known.quality) <= QUALITIES.indexOf(found.quality) ? known.quality : found.quality,
            seeders: Math.max(known.seeders, found.seeders),
            rank: Math.min(known.rank, found.rank),
          }
        : found,
    )
  }

  return [...byHash.values()].toSorted(
    (left, right) =>
      QUALITIES.indexOf(left.quality) - QUALITIES.indexOf(right.quality) ||
      right.seeders - left.seeders ||
      left.rank - right.rank ||
      left.infoHash.localeCompare(right.infoHash),
  )
}

// What a release name puts straight after the title when it leaves the year out.
const RELEASE_TAG = /^(?:\d{3,4}[pi]|4k|uhd|blu ?ray|b[dr]rip|dvd|hd|web|x26[45]|h ?26[45]|hevc|remux|extended|remastered)/

// A collection's other films are full length. Trailers and extras are far smaller than the film.
const FEATURE_SIZE_RATIO = 0.25

/** Whether a name inside a torrent is this movie, and not another film from the same series. */
export const namesMovie = (name: string, title: string, year: number | null): boolean => {
  const wanted = normalizedName(title)
  const numbered = normalizedName(name)
  // Collections often number their files: "02 - Toy Story 2". Some titles start with a number too.
  const words = [numbered, numbered.replace(/^\d{1,2} /, "")].find((each) => each === wanted || each.startsWith(`${wanted} `))

  if (wanted === "" || words === undefined) return false

  const rest = words.slice(wanted.length).trim()
  const namedYear = /^(?:19|20)\d{2}(?= |$)/.exec(rest)?.[0]

  if (namedYear) return year === null || Number(namedYear) === year

  return rest === "" || RELEASE_TAG.test(rest)
}

const fileName = (path: string) => path.split("/").at(-1) ?? path

const movieFiles = (videos: ReadonlyArray<TorrentFile>, wanted: Wanted) => {
  const named = videos.filter((file) => {
    const folders = file.path.split("/").slice(0, -1)
    const names = [fileName(file.path).replace(/\.[a-z0-9]+$/i, "")]

    // A collection may keep each film in a folder of its own. The top folder names the whole torrent.
    if (folders.length > 1) names.push(folders.at(-1) ?? "")

    return names.some((name) => namesMovie(name, wanted.title, wanted.year))
  })

  if (named.length > 0) return named

  const largest = Math.max(...videos.map((file) => file.bytes))
  const features = videos.filter((file) => file.bytes >= largest * FEATURE_SIZE_RATIO)

  // With several films and none recognised, guessing would play the wrong one.
  return features.length === 1 ? features : []
}

const episodeFiles = (videos: ReadonlyArray<TorrentFile>, episode: NonNullable<Wanted["episode"]>) => {
  const named = videos.filter((file) => namesEpisode(fileName(file.path), episode))

  if (named.length > 0) return named

  // Some torrents name only the folder. A folder can also name a range, "Show S01E01-E26", so it is
  // believed only when it holds one video, not counting a sample of it.
  const inFolder = videos.filter((file) => namesEpisode(file.path, episode) && !/\bsample\b/i.test(fileName(file.path)))

  return inFolder.length === 1 ? inFolder : []
}

/** The file inside a torrent to play, or undefined when it does not hold the programme. */
export const fileFor = (files: ReadonlyArray<TorrentFile>, wanted: Wanted): TorrentFile | undefined => {
  const videos = files.filter((file) => /\.(mkv|mp4|m4v|avi|webm|ts)$/i.test(file.path))
  const matching = wanted.episode ? episodeFiles(videos, wanted.episode) : movieFiles(videos, wanted)

  return matching.toSorted((left, right) => right.bytes - left.bytes || left.path.localeCompare(right.path))[0]
}
