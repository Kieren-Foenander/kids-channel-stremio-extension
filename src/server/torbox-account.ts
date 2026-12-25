import { Effect, Option, Redacted } from "effect"
import { effect } from "reylo/effect"
import { atomically } from "./atomically"
import { seal, unseal } from "./crypto"
import { Invalid, Unavailable } from "./errors"
import { timestamp } from "./households"
import { later } from "./services"
import setToken from "./sql/households/set_torbox.sql"
import readToken from "./sql/households/torbox.sql"
import listAddedTorrents from "./sql/streams/added_torrents.sql"
import clearStreams from "./sql/streams/clear.sql"
import clearBans from "./sql/streams/clear_bans.sql"
import * as Streams from "./streams"
import * as TorBox from "./torbox"

/** The Household's own TorBox account. Its token is stored sealed and never leaves the server. */

export const status = (householdId: string) =>
  Effect.map(effect(readToken, { id: householdId }), (stored) => ({ connectedAt: stored?.ciphertext ? stored.updatedAt : null }))

export const token = (householdId: string) =>
  Effect.gen(function* () {
    const stored = yield* effect(readToken, { id: householdId })

    if (!stored?.ciphertext || !stored.iv) return Option.none<Redacted.Redacted>()

    const opened = yield* unseal(householdId, { ciphertext: stored.ciphertext, iv: stored.iv })

    if (Option.isNone(opened)) yield* Effect.logError("A stored TorBox token does not open. Is CONFIG_SECRET another one?", { householdId })

    return opened
  })

/** Deletes the torrents we added from an account we are about to lose the token of. */
export const tidy = (householdId: string) =>
  Effect.gen(function* () {
    const current = yield* token(householdId)
    const torrents = Option.isSome(current) ? yield* effect(listAddedTorrents, { household_id: householdId }) : []

    if (Option.isNone(current) || torrents.length === 0) return

    yield* later(
      "Tidying the TorBox account",
      Effect.forEach(torrents, ({ torrentId }) => Effect.ignore(TorBox.remove(current.value, torrentId)), { concurrency: 4, discard: true }),
    )
  })

/** Runs a change that deletes streams, then deletes the torrents we added for them. */
export const releasing = <A, E, R>(householdId: string, change: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const before = yield* effect(listAddedTorrents, { household_id: householdId })
    const result = yield* change

    if (before.length === 0) return result

    const after = new Set((yield* effect(listAddedTorrents, { household_id: householdId })).map(({ torrentId }) => torrentId))
    const released = before.filter(({ torrentId }) => !after.has(torrentId))
    const current = yield* token(householdId)

    if (Option.isSome(current) && released.length > 0) {
      yield* later(
        "Deleting torrents that are out of use",
        Effect.forEach(released, ({ torrentId }) => Streams.cleanUp(current.value, householdId, torrentId), { concurrency: 4, discard: true }),
      )
    }

    return result
  })

const replace = (householdId: string, sealed: { readonly ciphertext: string; readonly iv: string; readonly updated_at: string } | null) =>
  atomically([
    setToken.bindParams({ id: householdId, ciphertext: null, iv: null, updated_at: null, ...sealed }),
    // They belong to the account that was connected before.
    clearStreams.bindParams({ household_id: householdId }),
    clearBans.bindParams({ household_id: householdId }),
  ])

export const connect = (householdId: string, text: string) =>
  Effect.gen(function* () {
    const isAccepted = yield* TorBox.accepts(Redacted.make(text)).pipe(Effect.mapError(() => new Unavailable({ service: "TorBox" })))

    if (!isAccepted) return yield* new Invalid({ reason: "TorBox rejected this token. Check it and try again." })

    const sealed = yield* seal(householdId, text)

    yield* tidy(householdId)
    yield* replace(householdId, { ...sealed, updated_at: yield* timestamp })
  })

export const disconnect = (householdId: string) =>
  Effect.gen(function* () {
    yield* tidy(householdId)
    yield* replace(householdId, null)
  })

