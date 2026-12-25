import { env, waitUntil } from "cloudflare:workers"
import { D1Client } from "@effect/sql-d1"
import { Effect, Layer, Logger, ManagedRuntime, Redacted } from "effect"
import { FetchHttpClient } from "effect/http"
import { type App, Background, Clips, ORIGINS, PreparationWorkflow, RateLimit, Settings } from "./services"

const Database = D1Client.layer({ db: env.DB }).pipe(Layer.orDie)

const settings = Settings.of({
  secret: Redacted.make(env.CONFIG_SECRET),
  // The browser tests answer for these services themselves (tools/e2e/serve.ts).
  origins: env.STUB_ORIGIN ? { cinemeta: env.STUB_ORIGIN, torbox: env.STUB_ORIGIN, zilean: env.STUB_ORIGIN, knaben: env.STUB_ORIGIN } : ORIGINS,
})

const workflow = PreparationWorkflow.of({
  start: ({ runId, householdId }) =>
    Effect.tryPromise(() => env.TV_PREPARATION.create({ id: runId, params: { runId, householdId } })),
  // The run is already marked as ended in the database, so one that cannot be stopped does nothing more.
  stop: (runId) => Effect.ignore(Effect.tryPromise(async () => (await env.TV_PREPARATION.get(runId)).terminate())),
})

const rateLimit = RateLimit.of({
  allows: (key) => Effect.map(Effect.promise(() => env.ATTEMPTS.limit({ key })), ({ success }) => success),
})

const clips = Clips.of({
  // The host is not looked at: the binding only ever answers from this deployment's own files.
  read: (path) => Effect.promise(async () => (await env.ASSETS.fetch(new URL(path, "https://assets.local"))).arrayBuffer()),
})

const AppLive: Layer.Layer<App> = Layer.mergeAll(
  Database,
  FetchHttpClient.layer,
  Layer.succeed(Settings, settings),
  Layer.succeed(Background, Background.of({ waitUntil })),
  Layer.succeed(PreparationWorkflow, workflow),
  Layer.succeed(RateLimit, rateLimit),
  Layer.succeed(Clips, clips),
)

/** One runtime per isolate. Bindings come from `cloudflare:workers`, so nothing here waits on a request. */
export const runtime = ManagedRuntime.make(Layer.merge(AppLive, Logger.layer([Logger.consoleJson])))
