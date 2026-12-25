import { Schema } from "effect"
import { ChannelType, ProgrammeType } from "./content"

/** What the Parent Page can ask the server for, and the input each call takes. src/server/calls.ts answers them. */

export const Pin = Schema.String.check(Schema.isPattern(/^\d{6}$/, { message: "Enter a PIN of six digits." }))

/** From the address of the page. It says which Household; the session cookie says a Parent is there. */
const Secret = Schema.String.check(Schema.isPattern(/^[\w-]{1,100}$/))

const Id = Schema.String.check(Schema.isPattern(/^[\w-]{1,100}$/))

const ImdbId = Schema.String.check(Schema.isPattern(/^tt\d{1,15}$/))

const VideoId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100))

const ChannelName = Schema.Trim.check(Schema.isMinLength(1, { message: "Give the Channel a name of up to 40 characters." }), Schema.isMaxLength(40, { message: "Give the Channel a name of up to 40 characters." }))

const Query = Schema.Trim.check(Schema.isMinLength(2, { message: "Search for 2 to 100 characters." }), Schema.isMaxLength(100, { message: "Search for 2 to 100 characters." }))

const Token = Schema.Trim.check(Schema.isMinLength(1, { message: "Enter your TorBox API token." }), Schema.isMaxLength(512, { message: "Enter your TorBox API token." }))

const Placement = Schema.Struct({ channelId: Id, startingEpisodeId: Schema.optional(VideoId) })

const Placements = Schema.Array(Placement).check(Schema.isMaxLength(20))

const household = { secret: Secret }

const channel = { ...household, channelId: Id }

const programme = { ...household, programmeId: Id }

/** Calls that make or end a Parent session. */
export const AccessInputs = {
  createHousehold: Schema.Struct({ pin: Pin }),
  unlock: Schema.Struct({ ...household, pin: Pin }),
  getSession: Schema.Struct(household),
  changePin: Schema.Struct({ ...household, currentPin: Pin, newPin: Pin }),
  deleteHousehold: Schema.Struct({ ...household, currentPin: Pin, confirmation: Schema.Literal("DELETE") }),
}

/** Calls for an unlocked Parent Page. */
export const CallInputs = {
  getOverview: Schema.Struct(household),

  // Channels
  listChannels: Schema.Struct(household),
  createChannel: Schema.Struct({ ...household, type: ChannelType, name: ChannelName }),
  getChannelProgrammes: Schema.Struct(channel),
  renameChannel: Schema.Struct({ ...channel, name: ChannelName }),
  deleteChannel: Schema.Struct(channel),

  // a TV Channel
  getTvChannel: Schema.Struct(channel),
  getPreparation: Schema.Struct(channel),
  undoTv: Schema.Struct(channel),
  regenerateTv: Schema.Struct(channel),
  setPaused: Schema.Struct({ ...channel, programmeId: Id, isPaused: Schema.Boolean }),
  setShowProgress: Schema.Struct({ ...channel, programmeId: Id, videoId: VideoId }),

  // a Movie Channel
  getMovieChannel: Schema.Struct(channel),
  resetMovies: Schema.Struct(channel),

  // the Approved Library
  searchTitles: Schema.Struct({ ...household, query: Query }),
  getTitle: Schema.Struct({ ...household, type: ProgrammeType, imdbId: ImdbId }),
  getLibrary: Schema.Struct(household),
  getProgramme: Schema.Struct(programme),
  approve: Schema.Struct({
    ...household,
    type: ProgrammeType,
    imdbId: ImdbId,
    placements: Placements.check(Schema.isMinLength(1, { message: "Choose at least one Channel." })),
  }),
  /** Without any placement, the programme leaves the library. */
  setPlacements: Schema.Struct({ ...programme, placements: Placements }),
  removeProgramme: Schema.Struct(programme),

  // TorBox
  getTorBox: Schema.Struct(household),
  connectTorBox: Schema.Struct({ ...household, token: Token }),
  disconnectTorBox: Schema.Struct(household),
}

export type CallName = keyof typeof CallInputs
