/**
 * Serves the app for the browser tests (e2e/), the way `bun run dev` does but apart from it:
 *
 *   - its own stage, `e2e`, on its own port, so it runs beside a dev server;
 *   - state kept in .alchemy rather than the Cloudflare account, so it needs no sign-in and runs in CI;
 *   - a new, empty database every time, with every migration applied;
 *   - stand-ins for Cinemeta, TorBox and the torrent indexes (stub.ts), so nothing outside is asked;
 *   - a readiness address on E2E_READY_PORT that answers only once the app has rendered a page. The first
 *     render compiles the app, which can take longer than e2e waits for one answer, so e2e waits on that
 *     address instead of the app's own (e2e.config.ts).
 *
 * e2e starts this and stops it when the tests finish.
 */
import { execFileSync, spawn } from "node:child_process"
import { rmSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { E2E_PORT, E2E_READY_PORT, E2E_STUB_PORT } from "./constants"
import { startStub } from "./stub"

const STAGE = "e2e"

// Forget the last run's stage, so this one makes a new database.
rmSync(join(".alchemy/state/KidsChannels", STAGE), { recursive: true, force: true })

// The build types the .sql queries from this schema (tools/schema.mjs).
execFileSync("bun", ["run", "db:types"], { stdio: "inherit" })

const stub = startStub()

const server = spawn("bunx", ["alchemy", "dev", "--stage", STAGE, "--no-input", "--env-file", "tools/e2e/e2e.env"], {
  stdio: "inherit",
  env: {
    ...process.env,
    ALCHEMY_LOCAL_STATE: "1",
    KIDS_DEV_PORT: String(E2E_PORT),
    CONFIG_SECRET: "a made-up secret for the browser tests",
    STUB_ORIGIN: `http://127.0.0.1:${E2E_STUB_PORT}`,
  },
})

let ready = false

const readiness = createServer((_, response) => {
  response.writeHead(ready ? 200 : 503).end(ready ? "ready" : "starting")
}).listen(E2E_READY_PORT, "127.0.0.1")

/** Asks for the first page until it renders, giving each try as long as the first compile takes. */
const warmUp = async () => {
  while (!ready) {
    try {
      const response = await fetch(`http://localhost:${E2E_PORT}/`, { signal: AbortSignal.timeout(120_000) })

      ready = response.status < 500
    } catch {
      // Not listening yet.
    }

    if (!ready) await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

void warmUp()

const stop = () => {
  stub.close()
  readiness.close()
  server.kill("SIGTERM")
}

process.on("SIGTERM", stop)

process.on("SIGINT", stop)

server.on("exit", (code) => process.exit(code ?? 0))
