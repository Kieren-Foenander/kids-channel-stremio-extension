import { Cause, Context, Effect } from "effect"
import type { HttpClient } from "effect/http"
import type { SqlClient } from "effect/sql"
import type { Redacted } from "effect"

/** What the server code needs from the Worker around it. src/server/runtime.ts gives the real ones. */

export interface Origins {
  readonly cinemeta: string
  readonly torbox: string
  readonly zilean: string
  readonly knaben: string
}

export const ORIGINS: Origins = {
  cinemeta: "https://v3-cinemeta.strem.io",
  torbox: "https://api.torbox.app/v1/api",
  zilean: "https://zileanfortheweebs.midnightignite.me",
  knaben: "https://api.knaben.org",
}

export class Settings extends Context.Service<
  Settings,
  {
    /** Signs Parent sessions and seals TorBox tokens. Changing it ends every session and loses every token. */
    readonly secret: Redacted.Redacted
    readonly origins: Origins
  }
>()("Settings") {}

/** Keeps the Worker alive until the promise settles, after the response has gone. */
export class Background extends Context.Service<Background, { readonly waitUntil: (work: Promise<unknown>) => void }>()(
  "Background",
) {}

/** Starts and stops the Workflow that does a Preparation Run. */
export class PreparationWorkflow extends Context.Service<
  PreparationWorkflow,
  {
    readonly start: (run: { readonly runId: string; readonly householdId: string }) => Effect.Effect<void, Cause.UnknownError>
    readonly stop: (runId: string) => Effect.Effect<void>
  }
>()("PreparationWorkflow") {}

/** Limits how often one address can do something costly: make a Household, or try a PIN. */
export class RateLimit extends Context.Service<RateLimit, { readonly allows: (key: string) => Effect.Effect<boolean> }>()(
  "RateLimit",
) {}

/** Reads the clips in public/, which are deployed beside the Worker. */
export class Clips extends Context.Service<Clips, { readonly read: (path: string) => Effect.Effect<ArrayBuffer> }>()("Clips") {}

export type App = SqlClient.SqlClient | HttpClient.HttpClient | Settings | Background | PreparationWorkflow | RateLimit | Clips

/** Does the work after the response. A failure is logged as `what` and reaches nobody. */
export const later = <A, E, R>(what: string, work: Effect.Effect<A, E, R>): Effect.Effect<void, never, R | Background> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<R>()
    const { waitUntil } = yield* Background

    waitUntil(Effect.runPromiseWith(context)(Effect.catchCause(work, (cause) => Effect.logError(`${what} failed`, cause))))
  })
