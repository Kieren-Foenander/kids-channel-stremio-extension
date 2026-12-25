import type { ChannelType, StreamType } from "./content"

/**
 * What the add-on tells Stremio. Installed copies keep the ids and addresses in here, so none of
 * them can change: a Channel under another id is a different Channel to Stremio.
 */

export const TV_CATALOG = "kids-tv-channel"
export const MOVIE_CATALOG = "kids-movie-channel"

const PREFIX = "kids-channels"

export interface AddonChannel {
  readonly id: string
  readonly type: ChannelType
  readonly name: string
  readonly isDefault: boolean
}

/** Where the add-on is served, up to and including the Household's secret. */
export interface AddonAddress {
  readonly origin: string
  readonly secret: string
}

const addressOf = ({ origin, secret }: AddonAddress, ...path: ReadonlyArray<string | number>) =>
  [`${origin}/addons/${secret}`, ...path.map(encodeURIComponent)].join("/")

/** A poster, and the outline Stremio draws it in. */
// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- Stremio's own name for it
const posterOf = (poster: string, outline: "poster" | "square") => ({ poster, posterShape: outline })

const twoDigits = (value: number) => String(value).padStart(2, "0")

export const episodeCode = ({ season, episode }: { readonly season: number; readonly episode: number }) =>
  `S${twoDigits(season)}E${twoDigits(episode)}`

export const manifest = (householdId: string) => ({
  id: `community.kids-channels.${householdId}`,
  version: "0.4.2",
  name: "Kids Channels",
  description: "Parent-curated TV and Movie Channels for the household.",
  resources: ["catalog", "meta"],
  types: ["series", "movie"],
  catalogs: [
    { type: "series", id: TV_CATALOG, name: "Kids Channels - TV" },
    { type: "movie", id: MOVIE_CATALOG, name: "Kids Channels - Movies" },
  ],
  behaviorHints: { configurable: true, configurationRequired: false },
})

/** The two Channels every Household starts with have ids from before there could be more. */
export const stremioId = (channel: Pick<AddonChannel, "id" | "type" | "isDefault">): string =>
  channel.isDefault ? `${PREFIX}:${channel.type}` : `${PREFIX}:${channel.type}:${channel.id}`

export const catalog = (type: string, id: string, origin: string, channels: ReadonlyArray<AddonChannel>) => {
  const isTv = type === "series" && id === TV_CATALOG

  if (!isTv && !(type === "movie" && id === MOVIE_CATALOG)) return { metas: [] }

  const wanted: ChannelType = isTv ? "tv" : "movie"

  return {
    metas: channels
      .values()
      .filter((channel) => channel.type === wanted)
      .map((channel) => ({
        id: stremioId(channel),
        type,
        name: channel.name,
        description: isTv
          ? "A continuously replenished schedule from this Channel's assigned shows."
          : "This Channel's assigned movies, without repeats.",
        ...posterOf(`${origin}/assets/${wanted}-channel.svg`, "square"),
      }))
      .toArray(),
  }
}

// ---------------------------------------------------------------- a TV Channel

interface ScheduledEpisode {
  readonly position: number
  readonly title: string
  readonly background: string | null
  readonly videoId: string
  readonly season: number
  readonly episode: number
  readonly episodeTitle: string
  readonly released: string
  readonly overview: string | null
}

export const tvMeta = (channel: AddonChannel, schedule: ReadonlyArray<ScheduledEpisode>, address: AddonAddress) => {
  const [current] = schedule

  return {
    meta: {
      id: stremioId(channel),
      type: "series",
      name: channel.name,
      description: current
        ? `Current Programme: ${current.title} — ${current.episodeTitle}. Upcoming programmes alternate across this Channel's assigned shows.`
        : "No shows are assigned to this Channel.",
      ...posterOf(`${address.origin}/assets/tv-channel.svg`, "square"),
      background: current?.background ?? undefined,
      behaviorHints: current ? { defaultVideoId: current.videoId } : undefined,
      videos: schedule.map((programme) => ({
        id: programme.videoId,
        title: `${programme.title} — ${programme.episodeTitle}`,
        released: programme.released,
        // The place in the schedule, so Stremio plays episodes of different shows in this order. The
        // episode's own id stays, which Stremio needs for progress and subtitles.
        season: 1,
        episode: programme.position + 1,
        overview: programme.overview ?? undefined,
        streams: [
          {
            url: addressOf(address, "play", "series", channel.id, programme.videoId),
            behaviorHints: {
              // The same for every programme, which is what makes Stremio go on to the next one by itself.
              bingeGroup: `kids-channels-tv-${channel.id}`,
              filename: `${programme.title} - S${programme.season}E${programme.episode}`,
            },
          },
        ],
      })),
    },
  }
}

// ---------------------------------------------------------------- a Movie Channel

interface CurrentMovie {
  readonly cycle: number
  readonly position: number
  readonly imdbId: string
  readonly title: string
  readonly description: string | null
  readonly poster: string | null
  readonly background: string | null
  readonly releaseInfo: string | null
  readonly approvedAt: string
}

const signOffId = (channelId: string, { cycle, position }: CurrentMovie) => `${PREFIX}:movie-sign-off:${channelId}:${cycle}:${position}`

/** Older installs ask for the stream of a sign-off by its id, which once had no Channel in it. */
export const isSignOffId = (videoId: string) => /^kids-channels:movie-sign-off:(?:[^:]+:)?\d+:\d+$/.test(videoId)

export const movieMeta = (channel: AddonChannel, movie: CurrentMovie | null, address: AddonAddress) => ({
  meta: {
    id: stremioId(channel),
    type: "movie",
    name: channel.name,
    description: movie
      ? `Current Programme: ${movie.title}. The Channel stops after a short sign-off.`
      : "No movies are assigned to this Channel.",
    ...(movie?.poster ? posterOf(movie.poster, "poster") : posterOf(`${address.origin}/assets/movie-channel.svg`, "square")),
    background: movie?.background ?? undefined,
    releaseInfo: movie?.releaseInfo ?? undefined,
    behaviorHints: movie ? { defaultVideoId: movie.imdbId } : undefined,
    videos: movie
      ? [
          {
            id: movie.imdbId,
            title: movie.title,
            released: movie.approvedAt,
            season: 1,
            episode: 1,
            overview: movie.description ?? undefined,
            streams: [{ url: addressOf(address, "play", "movie", channel.id, movie.imdbId), behaviorHints: { filename: movie.title } }],
          },
          {
            id: signOffId(channel.id, movie),
            title: "Kids Channels sign-off",
            released: movie.approvedAt,
            season: 1,
            episode: 2,
            overview: "A five-second sign-off. Playback stops when it finishes.",
            // With a stream given here, Stremio asks no other add-on for one and shows no picker.
            streams: [
              {
                url: `${addressOf(address, "media", "movie-sign-off", channel.id, movie.cycle, movie.position)}.mp4`,
                behaviorHints: { filename: "kids-channels-sign-off.mp4" },
              },
            ],
          },
        ]
      : [],
  },
})

// ---------------------------------------------------------------- the stream resource, for older installs

export const signOffStreams = (origin: string) => ({
  streams: [
    {
      name: "Kids Channels",
      description: "Five-second sign-off",
      url: `${origin}/assets/movie-sign-off.mp4`,
      behaviorHints: { bingeGroup: "kids-channels-movie-sign-off", filename: "kids-channels-sign-off.mp4" },
    },
  ],
})

export const preparedStreams = (
  type: StreamType,
  stream: { readonly videoId: string; readonly quality: string; readonly filename: string } | null,
  address: AddonAddress,
) => ({
  streams: stream
    ? [
        {
          name: "Kids Channels",
          description: `${stream.quality} • TorBox ready`,
          url: addressOf(address, "watch", type, stream.videoId),
          behaviorHints: {
            bingeGroup:
              type === "series" ? "kids-channels-tv" : `kids-channels-${stream.quality.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`,
            filename: stream.filename,
          },
        },
      ]
    : [],
})
