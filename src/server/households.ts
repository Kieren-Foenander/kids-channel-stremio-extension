import { Clock, DateTime, Effect } from "effect"
import { effect } from "reylo/effect"
import { atomically } from "./atomically"
import { digest, hashPin, isPin, randomToken } from "./crypto"
import { Invalid, NotFound, TooManyAttempts } from "./errors"
import { RateLimit } from "./services"
import addChannel from "./sql/channels/add.sql"
import addHousehold from "./sql/households/add.sql"
import clearAttempts from "./sql/households/clear_attempts.sql"
import countAttempt from "./sql/households/count_attempt.sql"
import findHousehold from "./sql/households/find.sql"
import storedPin from "./sql/households/pin.sql"
import removeHousehold from "./sql/households/remove.sql"
import setPin from "./sql/households/set_pin.sql"

export interface Household {
  readonly id: string
  /** In the address of the Parent Page and the add-on. Whoever has it can watch; the PIN guards the rest. */
  readonly secret: string
  readonly authVersion: number
}

const newId = Effect.sync(() => crypto.randomUUID())

export const timestamp = Effect.map(DateTime.now, DateTime.formatIso)

export const create = (pin: string, address: string) =>
  Effect.gen(function* () {
    const limit = yield* RateLimit

    if (!(yield* limit.allows(`create:${networkOf(address)}`))) return yield* new TooManyAttempts({ retryAfterSeconds: 60 })

    const id = yield* newId
    const secret = yield* randomToken(32)
    const { pinSalt, pinHash } = yield* hashPin(pin)
    const now = yield* timestamp

    yield* atomically([
      addHousehold.bindParams({ id, secret, pin_salt: pinSalt, pin_hash: pinHash, now }),
      addChannel.bindParams({ id: yield* newId, household_id: id, type: "tv", name: "TV Channel", legacy_key: "tv", now }),
      addChannel.bindParams({ id: yield* newId, household_id: id, type: "movie", name: "Movie Channel", legacy_key: "movie", now }),
    ])

    return { id, secret, authVersion: 1 } satisfies Household
  })

export const find = (secret: string) =>
  Effect.gen(function* () {
    const household = yield* effect(findHousehold, { secret })

    return household ?? (yield* new NotFound({ what: "This Household" }))
  })

// ---------------------------------------------------------------- the PIN

const WINDOW_SECONDS = 15 * 60

const TRIES_FROM_ONE_ADDRESS = 5

/** Over all addresses, so trying from many does not help. */
const TRIES_AT_ONE_HOUSEHOLD = 30

/** One home has a whole /64 of IPv6 addresses to try from, so all of it counts as one. */
export const networkOf = (address: string): string => {
  if (!address.includes(":")) return address

  const [head = "", tail] = address.split("::")
  const start = head.split(":").filter((group) => group !== "")
  const end = tail === undefined ? [] : tail.split(":").filter((group) => group !== "")
  const zeros = Array.from({ length: Math.max(0, 8 - start.length - end.length) }, () => "0")

  return [...start, ...zeros, ...end].slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(":")
}

/**
 * Checks the Parent's PIN. The try is counted before the PIN is looked at, so many sent at once are
 * all counted, and a right PIN clears the count.
 */
export const checkPin = (household: Household, pin: string, address: string) =>
  Effect.gen(function* () {
    const limit = yield* RateLimit

    if (!(yield* limit.allows(`pin:${household.id}`))) return yield* new TooManyAttempts({ retryAfterSeconds: 60 })

    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000)
    const counted = { household_id: household.id, now, window_start: now - WINDOW_SECONDS }

    const [here, everywhere] = yield* atomically([
      countAttempt.bindParams({ ...counted, origin: yield* digest(networkOf(address)) }),
      countAttempt.bindParams({ ...counted, origin: "everywhere" }),
    ])

    const over = here.attempts > TRIES_FROM_ONE_ADDRESS ? here : everywhere.attempts > TRIES_AT_ONE_HOUSEHOLD ? everywhere : null

    if (over) return yield* new TooManyAttempts({ retryAfterSeconds: over.windowStartedAt + WINDOW_SECONDS - now })

    const stored = yield* effect(storedPin, { id: household.id })

    if (!stored || !(yield* isPin(pin, stored))) return yield* new Invalid({ reason: "That PIN is not right." })

    yield* effect(clearAttempts, { household_id: household.id })
  })

/** Changes the PIN, which ends every Parent session made before. */
export const changePin = (household: Household, pins: { readonly currentPin: string; readonly newPin: string }, address: string) =>
  Effect.gen(function* () {
    if (pins.currentPin === pins.newPin) return yield* new Invalid({ reason: "Choose a new PIN that differs from the current PIN." })

    yield* checkPin(household, pins.currentPin, address)

    const { pinSalt, pinHash } = yield* hashPin(pins.newPin)
    const changed = yield* effect(setPin, { id: household.id, pin_salt: pinSalt, pin_hash: pinHash })

    if (!changed) return yield* new NotFound({ what: "This Household" })

    return { ...household, authVersion: changed.authVersion }
  })

export const remove = (household: Household) => effect(removeHousehold, { id: household.id })
