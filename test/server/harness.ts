import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Clock, Effect, Layer, Logger, ManagedRuntime, Redacted } from "effect"
import { FetchHttpClient } from "effect/http"
import * as Addon from "~/server/addon"
import { type CallError, Calls, CurrentHousehold } from "~/server/calls"
import * as Households from "~/server/households"
import type { Household } from "~/server/households"
import { type App, Background, Clips, ORIGINS, PreparationWorkflow, RateLimit, Settings } from "~/server/services"
import { Outside } from "./outside"

/**
 * The real server code on a SQLite database with every migration applied. D1 is SQLite, so the
 * queries run as they do in production. Only what is outside the app is made up (outside.ts), and
 * the clock, which a test can move. Each server has a database of its own.
 */

const MIGRATIONS = readdirSync("migrations")
  .filter((file) => file.endsWith(".sql"))
  .toSorted()
  .map((file) => readFileSync(join("migrations", file), "utf8"))

export const PIN = "246810"

export const VIEWER = "203.0.113.7"

type Calls = typeof Calls

type CallInput<K extends keyof Calls> = Omit<Parameters<Calls[K]>[0], "secret">

type CallAnswer<K extends keyof Calls> = Effect.Success<ReturnType<Calls[K]>>

export const makeServer = () => {
  const directory = mkdtempSync(join(tmpdir(), "kids-channels-"))
  const filename = join(directory, "kids.sqlite")
  const database = new DatabaseSync(filename)

  for (const migration of MIGRATIONS) database.exec(migration)

  let ahead = 0
  const realClock = Effect.runSync(Effect.clockWith(Effect.succeed))
  const now = () => Date.now() + ahead

  const clock: Clock.Clock = Object.assign(Object.create(realClock), {
    currentTimeMillisUnsafe: now,
    currentTimeMillis: Effect.sync(now),
  })

  const outside = new Outside(now)
  const pending = new Set<Promise<unknown>>()
  const runs: Array<{ readonly runId: string; readonly householdId: string }> = []
  const stopped: Array<string> = []
  const limited = new Set<string>()

  const layer: Layer.Layer<App> = Layer.mergeAll(
    SqliteClient.layer({ filename }).pipe(Layer.orDie),
    FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, outside.fetch))),
    Layer.succeed(Settings, { secret: Redacted.make("a secret for tests"), origins: ORIGINS }),
    Layer.succeed(Background, {
      waitUntil: (work) => {
        pending.add(work)
        void work.finally(() => pending.delete(work))
      },
    }),
    Layer.succeed(PreparationWorkflow, {
      start: (run) => Effect.sync(() => void runs.push(run)),
      stop: (runId) => Effect.sync(() => void stopped.push(runId)),
    }),
    Layer.succeed(RateLimit, { allows: (key) => Effect.sync(() => !limited.has(key)) }),
    Layer.succeed(Clips, { read: (path) => Effect.sync(() => new Uint8Array(readFileSync(join("public", path))).buffer) }),
  )

  const runtime = ManagedRuntime.make(Layer.mergeAll(layer, Layer.succeed(Clock.Clock, clock), Logger.layer([])))
  const run = <A, E>(effect: Effect.Effect<A, E, App>) => runtime.runPromise(effect)

  /** Waits for everything that goes on after a response. */
  const settle = async () => {
    while (pending.size > 0) await Promise.all(pending)
  }

  const homeFor = (household: Household) => {
    const effectFor = <K extends keyof Calls>(name: K, input: CallInput<K>): Effect.Effect<CallAnswer<K>, CallError, App> => {
      const call: (data: never) => Effect.Effect<unknown, CallError, App | CurrentHousehold> = Calls[name]
      // SAFETY: Calls[name] takes exactly CallInput<K> with the secret. TypeScript cannot follow that through an index.
      const work = call({ ...input, secret: household.secret } as never)

      // SAFETY: and what it answers is by definition CallAnswer<K>.
      return Effect.provideService(work, CurrentHousehold, household) as Effect.Effect<CallAnswer<K>, CallError, App>
    }

    return {
      ...household,
      /** Makes a call as the unlocked Parent Page does, and waits for what it left to do. */
      call: async <K extends keyof Calls>(name: K, input: CallInput<K>): Promise<CallAnswer<K>> => {
        const answer = await run(effectFor(name, input))

        await settle()

        return answer
      },
      /** The message a call is refused with. */
      refusal: <K extends keyof Calls>(name: K, input: CallInput<K>) =>
        run(Effect.map(Effect.flip(effectFor(name, input)), (error) => error.message)),
      /** Asks the add-on for something, as Stremio does. */
      ask: async (path: string, init: { readonly method?: string; readonly headers?: Readonly<Record<string, string>> } = {}) => {
        const response = await run(
          Addon.handle(
            new Request(path.startsWith("http") ? path : `https://kids.test/addons/${household.secret}/${path}`, {
              ...init,
              headers: { "cf-connecting-ip": VIEWER, ...init.headers },
            }),
          ),
        )

        await settle()

        return response
      },
      channel: async (type: "tv" | "movie") => {
        const channels = await run(effectFor("listChannels", {}))
        const channel = channels.find((each) => each.type === type)

        if (!channel) throw new Error(`There is no ${type} Channel`)

        return channel
      },
    }
  }

  return {
    outside,
    /** The Preparation Runs started, oldest first. */
    runs,
    stopped,
    /** Keys the rate limit turns away. */
    limited,
    run,
    settle,
    household: async () => homeFor(await run(Households.create(PIN, VIEWER))),
    /** Moves the clock on. */
    wait: (amount: { readonly minutes?: number; readonly hours?: number }) => {
      ahead += ((amount.hours ?? 0) * 60 + (amount.minutes ?? 0)) * 60_000
    },
    /** Reads the database directly, for checking what is stored. */
    rows: (sql: string) => database.prepare(sql).all(),
    exec: (sql: string) => database.exec(sql),
    [Symbol.asyncDispose]: async () => {
      await settle()
      await runtime.dispose()
      database.close()
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

export type TestServer = ReturnType<typeof makeServer>

export type Home = Awaited<ReturnType<TestServer["household"]>>

// ---------------------------------------------------------------- made-up programmes

const DAY = 86_400_000

/** A show Cinemeta knows, with its episodes out a day apart, long ago. */
export const addShow = ({ outside }: TestServer, imdbId: string, name: string, episodes: number) => {
  outside.titles.set(imdbId, {
    type: "series",
    name,
    releaseInfo: "2018-2024",
    videos: Array.from({ length: episodes }, (_, index) => ({
      id: `${imdbId}:1:${index + 1}`,
      season: 1,
      episode: index + 1,
      title: `${name} ${index + 1}`,
      released: new Date(Date.UTC(2020, 0, 1) + index * DAY).toISOString(),
    })),
  })
}

export const addMovie = ({ outside }: TestServer, imdbId: string, name: string, runtime = "100 min") => {
  outside.titles.set(imdbId, { type: "movie", name, releaseInfo: "2010", runtime })
}

const hashFor = (seed: string) => Buffer.from(seed).toString("hex").padEnd(40, "0").slice(-40)

/** A torrent holding one programme, which TorBox has unless told otherwise. */
export const addSource = ({ outside }: TestServer, videoId: string, { isCached = true, name = "1080p" } = {}) => {
  const [imdbId = "", season, episode] = videoId.split(":")
  const title = outside.titles.get(imdbId)?.name ?? "Unknown"
  const release = season ? `${title} S0${season}E${String(episode).padStart(2, "0")} ${name}` : `${title} 2010 ${name}`

  const source = {
    hash: hashFor(`${videoId}${name}`),
    title: release,
    imdbId,
    seasons: season ? [Number(season)] : [],
    episodes: season ? [Number(episode)] : [],
    files: [{ id: 1, name: `${release}/${release}.mkv`, size: 1_000_000_000 }],
    isCached,
  }

  outside.sources.push(source)

  return source
}

/** Approves a title onto Channels and answers the programme's id. */
export const approve = async (home: Home, type: "show" | "movie", imdbId: string, channelIds?: ReadonlyArray<string>) => {
  const ids = channelIds ?? [(await home.channel(type === "show" ? "tv" : "movie")).id]
  const { id } = await home.call("approve", { type, imdbId, placements: ids.map((channelId) => ({ channelId })) })

  return id
}
