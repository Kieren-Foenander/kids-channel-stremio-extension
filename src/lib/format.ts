import type { Title } from "~/domain/content"

const pad = (value: number) => String(value).padStart(2, "0")

interface NumberedEpisode {
  readonly season: number
  readonly episode: number
}

export const episodeCode = ({ season, episode }: NumberedEpisode) => `S${pad(season)}E${pad(episode)}`

export const episodeLabel = (programme: NumberedEpisode & { readonly episodeTitle: string }) =>
  `${episodeCode(programme)} — ${programme.episodeTitle}`

const RELEASE_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })

/** One episode in a list that already says which season it is. */
export const episodeChoice = ({ episode, title, released }: { readonly episode: number; readonly title: string; readonly released: string }) =>
  `E${pad(episode)} — ${title} — ${RELEASE_DAY.format(new Date(released))}`

interface Details {
  readonly releaseInfo: string | null
  /** The first two, such as "Animation, Family". */
  readonly genres: string | null
  readonly imdbRating: string | null
}

/** "2024 · Animation, Family · IMDb 8.1", with what is known. */
export const programmeDetails = ({ releaseInfo, genres, imdbRating }: Details) =>
  [releaseInfo, genres, imdbRating && `IMDb ${imdbRating}`].filter(Boolean).join(" · ")

export const titleDetails = (title: Pick<Title, "releaseInfo" | "genres" | "imdbRating">) =>
  programmeDetails({ ...title, genres: title.genres.slice(0, 2).join(", ") })

export const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`
