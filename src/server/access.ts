import { Effect, Option } from "effect"
import { sessionEnd } from "./crypto"
import { Unauthorized } from "./errors"
import * as Households from "./households"
import type { Household } from "./households"
import * as Preparation from "./preparation"
import * as TorBoxAccount from "./torbox-account"

/** Who may see a Parent Page: whoever has its address, the PIN, and with that a session. */

export const SESSION_COOKIE = "kids_parent_session"

const session = (secret: string, token: string | undefined) =>
  Effect.gen(function* () {
    const household = yield* Households.find(secret).pipe(Effect.catchTag("NotFound", () => Effect.fail(new Unauthorized())))
    const endsAt = yield* sessionEnd(token ?? "", household)

    return Option.isSome(endsAt) ? { household, endsAt: endsAt.value } : yield* new Unauthorized()
  })

export const householdFor = (secret: string, token: string | undefined) => Effect.map(session(secret, token), ({ household }) => household)

/** When the Parent session ends, in epoch milliseconds. Null when there is none. */
export const sessionEndFor = (secret: string, token: string | undefined) =>
  session(secret, token).pipe(
    Effect.map(({ endsAt }): number | null => endsAt),
    Effect.catchTag("Unauthorized", () => Effect.succeed(null)),
  )

export const unlock = (secret: string, pin: string, address: string) =>
  Effect.gen(function* () {
    const household = yield* Households.find(secret)

    yield* Households.checkPin(household, pin, address)

    return household
  })

/** Deletes the Household and everything of it. Installed add-ons stop working. */
export const remove = (household: Household, pin: string, address: string) =>
  Effect.gen(function* () {
    yield* Households.checkPin(household, pin, address)
    yield* TorBoxAccount.tidy(household.id)
    yield* Preparation.stop(household.id, "The Household was deleted")
    yield* Households.remove(household)
  })
