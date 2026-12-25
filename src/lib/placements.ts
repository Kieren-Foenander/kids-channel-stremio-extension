import type { Episode } from "~/domain/content"

/** Where a show starts on each Channel it is added to. */

export type EpisodeChoice = Pick<Episode, "id" | "season" | "episode" | "title" | "released">

/** What the Parent chose, by Channel. Null once a season is picked and its episode is not yet. */
export type Starts = ReadonlyMap<string, string | null>

/** The first episode of all, until the Parent chooses. A show that lacks it needs a choice. */
export const startOn = (channelId: string, starts: Starts, episodes: ReadonlyArray<EpisodeChoice>): string | null => {
  const chosen = starts.get(channelId)

  if (chosen !== undefined) return chosen

  return episodes.find(({ season, episode }) => season === 1 && episode === 1)?.id ?? null
}

export const withStart = (starts: Starts, channelId: string, episodeId: string | null): Starts => new Map(starts).set(channelId, episodeId)

/** The Channels with the episode to start from on each, or null while one is still to be chosen. */
export const placementsWithStarts = (channelIds: ReadonlyArray<string>, starts: Starts, episodes: ReadonlyArray<EpisodeChoice>) => {
  const placements = channelIds.flatMap((channelId) => {
    const startingEpisodeId = startOn(channelId, starts, episodes)

    return startingEpisodeId === null ? [] : [{ channelId, startingEpisodeId }]
  })

  return placements.length === channelIds.length ? placements : null
}
