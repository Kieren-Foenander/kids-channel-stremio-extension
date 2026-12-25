import { Effect } from "effect"
import * as Channels from "./channels"
import * as Library from "./library"
import * as Movies from "./movies"
import * as Tv from "./tv"

const SHOWN = 3

/** The Household's Channels with what each is playing, and what a TV Channel plays after that. */
export const overview = (householdId: string) =>
  Effect.gen(function* () {
    const { approved, channels } = yield* Effect.all({ approved: Library.counts(householdId), channels: Channels.list(householdId) })

    return {
      approved,
      tv: yield* Effect.forEach(
        channels.filter((channel) => channel.type === "tv"),
        (channel) => Effect.map(Tv.schedule(channel, SHOWN), (schedule) => ({ id: channel.id, name: channel.name, schedule })),
      ),
      movies: yield* Effect.forEach(
        channels.filter((channel) => channel.type === "movie"),
        (channel) => Effect.map(Movies.current(channel), (current) => ({ id: channel.id, name: channel.name, current })),
      ),
    }
  })
