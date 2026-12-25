import * as Cloudflare from "@alchemy.run/cloudflare"
import * as GitHub from "@alchemy.run/github"
import * as Alchemy from "alchemy"
import * as Output from "alchemy/Output"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type { PreparationParams } from "./src/server/preparation-workflow"

/**
 * Everything the app runs on, declared in one place. `alchemy deploy --stage <name>` makes it so.
 *
 * Each stage is a separate copy with its own Worker, database and Workflow.
 *   prod      the live app. It keeps the names it had before Alchemy, so the address and the data stay.
 *   pr-<n>    a preview for one pull request, made and removed by .github/workflows/deploy.yml.
 *   anything else is yours to try things in (the default is live_<your user name>).
 */

const PRODUCTION = "prod"
const STATE_STORE = "kids-channels-state-store"

/** The resources the live app was first deployed with, by name. Other stages get generated names. */
const LIVE_NAMES = { worker: "kids-channels", database: "kids-channels", workflow: "kids-channels-tv-preparation" } as const

type Names = typeof LIVE_NAMES | null

// The live database holds every family's Channels, so Alchemy refuses any plan that would delete or replace it.
const database = (names: Names) =>
  Cloudflare.D1.Database("Database", { name: names?.database, migrations: "./migrations" }).pipe(
    Alchemy.RemovalPolicy.protect(names !== null),
  )

/**
 * Signs Parent sessions and seals the stored TorBox tokens. The live Worker already holds its own, and
 * Cloudflare never shows it again, so it is not declared there: Alchemy leaves a secret alone that it did
 * not put there itself. Declaring it for prod and taking it out again would delete it.
 */
const secret = Config.Redacted("CONFIG_SECRET")

// Set by tools/e2e/serve.ts: the browser tests stand in for Cinemeta, TorBox and the torrent indexes.
const stubOrigin = Config.String("STUB_ORIGIN").pipe(Config.withDefault(""))

const bindings = (names: Names) => ({
  DB: database(names),
  TV_PREPARATION: Cloudflare.Workflow<PreparationParams>("TvPreparation", {
    workflowName: names?.workflow,
    className: "TvSchedulePreparationWorkflow",
  }),
  // Making Households and trying PINs, per address or Household. src/server/households.ts counts PINs itself too.
  ATTEMPTS: Cloudflare.RateLimit("Attempts", { namespaceId: 1001, simple: { limit: 10, period: 60 } }),
  STUB_ORIGIN: stubOrigin,
})

/** The bindings the Worker is given. src/env.d.ts makes them the type of `env`. */
export type WebsiteEnv = Cloudflare.InferEnv<ReturnType<typeof bindings> & { readonly CONFIG_SECRET: typeof secret }>

export default Alchemy.Stack(
  "KidsChannels",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
    // State is kept in the Cloudflare account, so a laptop and CI see the same thing. The browser tests
    // run on a machine with no Cloudflare account, so they keep it in .alchemy instead.
    state: process.env.ALCHEMY_LOCAL_STATE === "1" ? Alchemy.localState() : Cloudflare.state({ workerName: STATE_STORE }),
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage
    const names = stage === PRODUCTION ? LIVE_NAMES : null

    const app = yield* Cloudflare.Website.Vite("Website", {
      name: names?.worker,
      // src/server.ts answers Stremio and leaves the Parent Page to TanStack Start.
      main: "src/server.ts",
      compatibility: { date: "2026-11-01", flags: ["nodejs_compat", "global_fetch_strictly_public"] },
      env: names ? bindings(names) : { ...bindings(names), CONFIG_SECRET: secret },
      // Every five minutes, in turn: prepare what plays next, look for new episodes, delete old torrents. Daily: old rows. See `scheduled` in src/server.ts.
      crons: ["*/5 * * * *", "0 3 * * *"],
      // Traces stay off: they record the addresses the Worker fetches, and TorBox takes its token in one.
      observability: { enabled: true, logs: { enabled: true, invocationLogs: true }, traces: { enabled: false } },
      // The browser tests serve their own copy on another port, beside a `bun run dev` already running.
      dev: process.env.KIDS_DEV_PORT ? { port: Number(process.env.KIDS_DEV_PORT), strictPort: true } : undefined,
    })

    const github = yield* GitHub.GitHubEnv

    if (github?.pr) {
      yield* GitHub.Comment("PreviewComment", {
        owner: github.owner,
        repository: github.repository,
        issueNumber: github.pr,
        body: Output.interpolate`**Preview:** ${app.url}\n\nBuilt from ${github.sha.slice(0, 7)}. It has its own empty database, and is removed when this pull request closes.`,
      })
    }

    return { url: app.url }
  }),
)
