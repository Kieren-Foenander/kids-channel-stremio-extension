import { Schema } from "effect"

/** What a household can approve, and the Channels it can put it on. */

export const ProgrammeType = Schema.Literals(["show", "movie"])

export type ProgrammeType = typeof ProgrammeType.Type

export const ChannelType = Schema.Literals(["tv", "movie"])

export type ChannelType = typeof ChannelType.Type

/** Stremio's own name for the same thing, used in its addresses and for stored streams. */
export const StreamType = Schema.Literals(["series", "movie"])

export type StreamType = typeof StreamType.Type

export const channelTypeFor = (type: ProgrammeType): ChannelType => (type === "show" ? "tv" : "movie")

export const channelTypeForStream = (type: StreamType): ChannelType => (type === "series" ? "tv" : "movie")

/** The database enforces this too, with a trigger. The Parent Page uses it to stop offering another. */
export const CHANNELS_PER_TYPE = 5

export interface Episode {
  readonly id: string
  readonly season: number
  readonly episode: number
  readonly title: string
  readonly released: string
  readonly overview: string | null
}

/** A show or movie as Cinemeta describes it. */
export interface Title {
  readonly id: string
  readonly type: ProgrammeType
  readonly title: string
  readonly description: string | null
  readonly poster: string | null
  readonly background: string | null
  readonly releaseInfo: string | null
  readonly genres: ReadonlyArray<string>
  readonly imdbRating: string | null
}

export interface TitleDetail extends Title {
  readonly runtimeMinutes: number | null
  /** The regular episodes that are out, in order. Empty for a movie. */
  readonly episodes: ReadonlyArray<Episode>
}

export const firstEpisode = <A extends Pick<Episode, "season" | "episode">>(episodes: ReadonlyArray<A>): A | undefined =>
  episodes.find(({ season, episode }) => season === 1 && episode === 1) ?? episodes[0]
