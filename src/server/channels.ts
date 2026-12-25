import { Effect } from "effect"
import { effect } from "reylo/effect"
import { CHANNELS_PER_TYPE, type ChannelType } from "~/domain/content"
import { atomically, isRefusedBy } from "./atomically"
import { Invalid, NotFound } from "./errors"
import { timestamp } from "./households"
import addChannel from "./sql/channels/add.sql"
import findChannel from "./sql/channels/find.sql"
import listChannels from "./sql/channels/list.sql"
import listProgrammes from "./sql/channels/programmes.sql"
import removeChannel from "./sql/channels/remove.sql"
import removeProgrammesOnlyHere from "./sql/channels/remove_programmes_only_here.sql"
import renameChannel from "./sql/channels/rename.sql"
import * as TorBoxAccount from "./torbox-account"

export interface Channel {
  readonly id: string
  readonly householdId: string
  readonly type: ChannelType
  readonly name: string
  /** Set on the two Channels a Household starts with, which kept the addresses from before there could be more. */
  readonly isDefault: boolean
}

export const list = (householdId: string) => effect(listChannels, { household_id: householdId })

export const find = (householdId: string, id: string, type?: ChannelType) =>
  Effect.gen(function* () {
    const channel = yield* effect(findChannel, { id, household_id: householdId })

    if (!channel || (type && channel.type !== type)) return yield* new NotFound({ what: "This Channel" })

    return channel
  })

export const create = (householdId: string, { type, name }: { readonly type: ChannelType; readonly name: string }) =>
  Effect.gen(function* () {
    const id = crypto.randomUUID()

    yield* effect(addChannel, { id, household_id: householdId, type, name, legacy_key: null, now: yield* timestamp }).pipe(
      Effect.catchIf(isRefusedBy("channel type limit reached"), () =>
        Effect.fail(new Invalid({ reason: `A Household can have ${CHANNELS_PER_TYPE} ${type === "tv" ? "TV" : "Movie"} Channels.` })),
      ),
    )

    return { id, householdId, type, name, isDefault: false } satisfies Channel
  })

export const rename = (channel: Channel, name: string) => effect(renameChannel, { id: channel.id, name })

/** What the Channel plays, for the Parent to see before deleting it. */
export const programmes = (channel: Channel) => effect(listProgrammes, { channel_id: channel.id })

/** Deletes the Channel, and the programmes that no other Channel has. */
export const remove = (channel: Channel) =>
  TorBoxAccount.releasing(
    channel.householdId,
    atomically([removeProgrammesOnlyHere.bindParams({ channel_id: channel.id }), removeChannel.bindParams({ id: channel.id })]),
  )
