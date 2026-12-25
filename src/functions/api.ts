import { createServerFn } from "@tanstack/react-start"
import { deleteCookie, getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server"
import { Clock, Effect, Schema } from "effect"
import { AccessInputs, CallInputs } from "~/domain/calls"
import * as Access from "~/server/access"
import { type CallError, Calls, CurrentHousehold } from "~/server/calls"
import { issueSession, SESSION_SECONDS, type SessionOwner } from "~/server/crypto"
import * as Households from "~/server/households"
import { runtime } from "~/server/runtime"
import type { App } from "~/server/services"

/**
 * Every call the Parent Page makes to the server. Each checks its input against src/domain/calls.ts,
 * looks up the Household whose session the cookie holds, and runs a call from src/server/calls.ts.
 * All are POSTs, so the Household's secret is never in an address. TanStack Start refuses any that
 * come from another site (src/start.ts).
 */

/** A failure is an answer here, not an exception, so the page can tell a locked session from a refusal. */
export type Outcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly isLocked: boolean; readonly isFault: boolean; readonly message: string }

const refused = (message: string, isLocked = false) => ({ ok: false as const, isLocked, isFault: false, message })

/** Nothing was wrong with what was asked. */
const FAULT = { ok: false as const, isLocked: false, isFault: true, message: "Something went wrong. Try again." }

const settle = <A>(work: Effect.Effect<A, CallError, App>): Promise<Outcome<A>> =>
  runtime.runPromise(
    work.pipe(
      Effect.map((value): Outcome<A> => ({ ok: true, value })),
      Effect.catchTags({
        Unauthorized: (error) => Effect.succeed(refused(error.message, true)),
        SqlError: (error) => Effect.as(Effect.logError("A call failed", error), FAULT),
      }),
      Effect.catch((error) => Effect.succeed(refused(error.message))),
      Effect.catchCause((cause) => Effect.as(Effect.logError("A call failed", cause), FAULT)),
    ),
  )

const authed = <A>({ secret }: { readonly secret: string }, work: Effect.Effect<A, CallError, App | CurrentHousehold>) => {
  const token = getCookie(Access.SESSION_COOKIE)

  return settle(
    Effect.flatMap(Access.householdFor(secret, token), (household) => Effect.provideService(work, CurrentHousehold, household)),
  )
}

const input = <S extends Schema.ConstraintDecoder<unknown>>(schema: S) => Schema.toStandardSchemaV1(schema)

const address = () => getRequestHeader("cf-connecting-ip") ?? "unknown"

// ---------------------------------------------------------------- the Parent session

const COOKIE = { httpOnly: true, secure: true, sameSite: "strict", path: "/" } as const

/** Sets the cookie and answers when the session ends, in epoch milliseconds. */
const startSession = (owner: SessionOwner) =>
  Effect.gen(function* () {
    setCookie(Access.SESSION_COOKIE, yield* issueSession(owner), { ...COOKIE, maxAge: SESSION_SECONDS })

    return { endsAt: (yield* Clock.currentTimeMillis) + SESSION_SECONDS * 1000 }
  })

export const createHousehold = createServerFn({ method: "POST" })
  .validator(input(AccessInputs.createHousehold))
  .handler(({ data }) =>
    settle(
      Effect.flatMap(Households.create(data.pin, address()), (household) =>
        Effect.map(startSession(household), (session) => ({ ...session, secret: household.secret })),
      ),
    ),
  )

export const getSession = createServerFn({ method: "POST" })
  .validator(input(AccessInputs.getSession))
  .handler(({ data }) =>
    settle(Effect.map(Access.sessionEndFor(data.secret, getCookie(Access.SESSION_COOKIE)), (endsAt) => ({ endsAt }))),
  )

export const unlock = createServerFn({ method: "POST" })
  .validator(input(AccessInputs.unlock))
  .handler(({ data }) => settle(Effect.flatMap(Access.unlock(data.secret, data.pin, address()), startSession)))

export const lock = createServerFn({ method: "POST" }).handler(() => deleteCookie(Access.SESSION_COOKIE, COOKIE))

export const changePin = createServerFn({ method: "POST" })
  .validator(input(AccessInputs.changePin))
  .handler(({ data }) =>
    authed(
      data,
      Effect.gen(function* () {
        return yield* startSession(yield* Households.changePin(yield* CurrentHousehold, data, address()))
      }),
    ),
  )

export const deleteHousehold = createServerFn({ method: "POST" })
  .validator(input(AccessInputs.deleteHousehold))
  .handler(({ data }) =>
    authed(
      data,
      Effect.gen(function* () {
        yield* Access.remove(yield* CurrentHousehold, data.currentPin, address())
        deleteCookie(Access.SESSION_COOKIE, COOKIE)
      }),
    ),
  )

// ---------------------------------------------------------------- Channels

export const getOverview = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getOverview))
  .handler(({ data }) => authed(data, Calls.getOverview(data)))

export const listChannels = createServerFn({ method: "POST" })
  .validator(input(CallInputs.listChannels))
  .handler(({ data }) => authed(data, Calls.listChannels(data)))

export const createChannel = createServerFn({ method: "POST" })
  .validator(input(CallInputs.createChannel))
  .handler(({ data }) => authed(data, Calls.createChannel(data)))

export const getChannelProgrammes = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getChannelProgrammes))
  .handler(({ data }) => authed(data, Calls.getChannelProgrammes(data)))

export const renameChannel = createServerFn({ method: "POST" })
  .validator(input(CallInputs.renameChannel))
  .handler(({ data }) => authed(data, Calls.renameChannel(data)))

export const deleteChannel = createServerFn({ method: "POST" })
  .validator(input(CallInputs.deleteChannel))
  .handler(({ data }) => authed(data, Calls.deleteChannel(data)))

// ---------------------------------------------------------------- a TV Channel

export const getTvChannel = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getTvChannel))
  .handler(({ data }) => authed(data, Calls.getTvChannel(data)))

export const getPreparation = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getPreparation))
  .handler(({ data }) => authed(data, Calls.getPreparation(data)))

export const undoTv = createServerFn({ method: "POST" })
  .validator(input(CallInputs.undoTv))
  .handler(({ data }) => authed(data, Calls.undoTv(data)))

export const regenerateTv = createServerFn({ method: "POST" })
  .validator(input(CallInputs.regenerateTv))
  .handler(({ data }) => authed(data, Calls.regenerateTv(data)))

export const setPaused = createServerFn({ method: "POST" })
  .validator(input(CallInputs.setPaused))
  .handler(({ data }) => authed(data, Calls.setPaused(data)))

export const setShowProgress = createServerFn({ method: "POST" })
  .validator(input(CallInputs.setShowProgress))
  .handler(({ data }) => authed(data, Calls.setShowProgress(data)))

// ---------------------------------------------------------------- a Movie Channel

export const getMovieChannel = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getMovieChannel))
  .handler(({ data }) => authed(data, Calls.getMovieChannel(data)))

export const resetMovies = createServerFn({ method: "POST" })
  .validator(input(CallInputs.resetMovies))
  .handler(({ data }) => authed(data, Calls.resetMovies(data)))

// ---------------------------------------------------------------- the Approved Library

export const searchTitles = createServerFn({ method: "POST" })
  .validator(input(CallInputs.searchTitles))
  .handler(({ data }) => authed(data, Calls.searchTitles(data)))

export const getTitle = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getTitle))
  .handler(({ data }) => authed(data, Calls.getTitle(data)))

export const getLibrary = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getLibrary))
  .handler(({ data }) => authed(data, Calls.getLibrary(data)))

export const getProgramme = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getProgramme))
  .handler(({ data }) => authed(data, Calls.getProgramme(data)))

export const approve = createServerFn({ method: "POST" })
  .validator(input(CallInputs.approve))
  .handler(({ data }) => authed(data, Calls.approve(data)))

export const setPlacements = createServerFn({ method: "POST" })
  .validator(input(CallInputs.setPlacements))
  .handler(({ data }) => authed(data, Calls.setPlacements(data)))

export const removeProgramme = createServerFn({ method: "POST" })
  .validator(input(CallInputs.removeProgramme))
  .handler(({ data }) => authed(data, Calls.removeProgramme(data)))

// ---------------------------------------------------------------- TorBox

export const getTorBox = createServerFn({ method: "POST" })
  .validator(input(CallInputs.getTorBox))
  .handler(({ data }) => authed(data, Calls.getTorBox(data)))

export const connectTorBox = createServerFn({ method: "POST" })
  .validator(input(CallInputs.connectTorBox))
  .handler(({ data }) => authed(data, Calls.connectTorBox(data)))

export const disconnectTorBox = createServerFn({ method: "POST" })
  .validator(input(CallInputs.disconnectTorBox))
  .handler(({ data }) => authed(data, Calls.disconnectTorBox(data)))
