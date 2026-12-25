import { Context, Effect, type Schema } from "effect"
import type { SqlError } from "effect/sql/SqlError"
import { CallInputs } from "~/domain/calls"
import * as Channels from "./channels"
import * as Cinemeta from "./cinemeta"
import { type DomainError, NotFound } from "./errors"
import type { Household } from "./households"
import * as Library from "./library"
import * as Movies from "./movies"
import * as Overview from "./overview"
import * as Preparation from "./preparation"
import { type App, later } from "./services"
import * as TorBoxAccount from "./torbox-account"
import * as Tv from "./tv"

/** What each call in src/domain/calls.ts does, for the Household whose Parent has unlocked it. */

export class CurrentHousehold extends Context.Service<CurrentHousehold, Household>()("CurrentHousehold") {}

export type CallError = DomainError | SqlError

type CallEffect<A> = Effect.Effect<A, CallError, App | CurrentHousehold>

/** Gives the call the Household's id beside its input. The input's own secret was only for finding it. */
const define =
  <S extends Schema.Top, A>(_input: S, run: (data: S["Type"], householdId: string) => Effect.Effect<A, CallError, App>) =>
  (data: S["Type"]): CallEffect<A> =>
    Effect.flatMap(CurrentHousehold, ({ id }) => run(data, id))

const prepare = (householdId: string) => later("Preparing the next programmes", Preparation.ensure(householdId))

/** Changes what the TV Channels play next, so other streams have to be ready. */
const thenPrepare = <A, E>(householdId: string, change: Effect.Effect<A, E, App>) => Effect.tap(change, () => prepare(householdId))

export const Calls = {
  getOverview: define(CallInputs.getOverview, (_, id) => Overview.overview(id)),

  // Channels
  listChannels: define(CallInputs.listChannels, (_, id) => Channels.list(id)),
  createChannel: define(CallInputs.createChannel, (data, id) => Channels.create(id, data)),
  getChannelProgrammes: define(CallInputs.getChannelProgrammes, (data, id) =>
    Effect.flatMap(Channels.find(id, data.channelId), Channels.programmes),
  ),
  renameChannel: define(CallInputs.renameChannel, (data, id) =>
    Effect.asVoid(Effect.flatMap(Channels.find(id, data.channelId), (channel) => Channels.rename(channel, data.name))),
  ),
  deleteChannel: define(CallInputs.deleteChannel, (data, id) =>
    thenPrepare(id, Effect.asVoid(Effect.flatMap(Channels.find(id, data.channelId), Channels.remove))),
  ),

  // a TV Channel
  getTvChannel: define(CallInputs.getTvChannel, (data, id) => Effect.flatMap(Channels.find(id, data.channelId, "tv"), Tv.overview)),
  getPreparation: define(CallInputs.getPreparation, (data, id) => Preparation.forChannel(id, data.channelId)),
  undoTv: define(CallInputs.undoTv, (data, id) =>
    thenPrepare(id, Effect.flatMap(Channels.find(id, data.channelId, "tv"), Tv.undo)),
  ),
  regenerateTv: define(CallInputs.regenerateTv, (data, id) =>
    thenPrepare(id, Effect.flatMap(Channels.find(id, data.channelId, "tv"), Tv.regenerate)),
  ),
  setPaused: define(CallInputs.setPaused, (data, id) =>
    thenPrepare(
      id,
      Effect.flatMap(Channels.find(id, data.channelId, "tv"), (channel) => Library.setPaused(channel, data.programmeId, data.isPaused)),
    ),
  ),
  setShowProgress: define(CallInputs.setShowProgress, (data, id) =>
    thenPrepare(
      id,
      Effect.flatMap(Channels.find(id, data.channelId, "tv"), (channel) => Tv.correctProgress(channel, data.programmeId, data.videoId)),
    ),
  ),

  // a Movie Channel
  getMovieChannel: define(CallInputs.getMovieChannel, (data, id) =>
    Effect.flatMap(Channels.find(id, data.channelId, "movie"), Movies.overview),
  ),
  resetMovies: define(CallInputs.resetMovies, (data, id) => Effect.flatMap(Channels.find(id, data.channelId, "movie"), Movies.reset)),

  // the Approved Library
  searchTitles: define(CallInputs.searchTitles, (data) => Cinemeta.search(data.query)),
  getTitle: define(CallInputs.getTitle, (data) =>
    Effect.gen(function* () {
      return (yield* Cinemeta.detail(data.type, data.imdbId)) ?? (yield* new NotFound({ what: "This title" }))
    }),
  ),
  getLibrary: define(CallInputs.getLibrary, (_, id) => Library.list(id)),
  getProgramme: define(CallInputs.getProgramme, (data, id) => Library.detail(id, data.programmeId)),
  approve: define(CallInputs.approve, (data, id) => thenPrepare(id, Library.approve(id, data))),
  setPlacements: define(CallInputs.setPlacements, (data, id) => thenPrepare(id, Library.place(id, data.programmeId, data.placements))),
  removeProgramme: define(CallInputs.removeProgramme, (data, id) => thenPrepare(id, Library.remove(id, data.programmeId))),

  // TorBox
  getTorBox: define(CallInputs.getTorBox, (_, id) => TorBoxAccount.status(id)),
  connectTorBox: define(CallInputs.connectTorBox, (data, id) =>
    Effect.andThen(TorBoxAccount.connect(id, data.token), later("Preparing with the new TorBox account", Preparation.restart(id))),
  ),
  disconnectTorBox: define(CallInputs.disconnectTorBox, (_, id) =>
    Effect.andThen(Preparation.stop(id, "Stopped because TorBox was disconnected"), TorBoxAccount.disconnect(id)),
  ),
}

export type CallOutput<K extends keyof typeof Calls> = Effect.Success<ReturnType<(typeof Calls)[K]>>
