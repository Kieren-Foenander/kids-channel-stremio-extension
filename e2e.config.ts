import { web } from "@e2e-dev/web"
import type { E2EConfig } from "e2e"
import { E2E_PORT, E2E_READY_PORT } from "./tools/e2e/constants"

/**
 * End-to-end tests of the Parent Page with e2e (https://e2e.com). Tests are e2e/web/*.e2e.ts and find
 * elements by test id only: see src/domain/test-ids.ts.
 *
 *   bun run e2e                      against their own copy of the app (tools/e2e/serve.ts)
 *   E2E_BASE_URL=<url> bun run e2e --tag smoke
 *                                    the smoke tests against a deployed copy, such as a PR preview
 */

const remote = process.env.E2E_BASE_URL

/** The app at E2E_BASE_URL, or else served by tools/e2e/serve.ts with a fresh database. */
const app = remote
  ? { url: remote }
  : {
      url: `http://localhost:${E2E_PORT}`,
      // serve.ts answers here once the app has rendered a page; e2e gives each try of the app itself 2 s.
      readyUrl: `http://127.0.0.1:${E2E_READY_PORT}/`,
      command: { executable: "bun", args: ["tools/e2e/serve.ts"], startupTimeout: 120_000, log: ".e2e/logs/app.log" },
    }

export default {
  tests: ["e2e/**/*.e2e.ts"],
  targets: [
    {
      name: "web",
      // Wide enough for the index down the side. One test uses the menu of a phone.
      engine: web({ viewport: { width: 1280, height: 800 }, colorScheme: "light", locale: "en-AU", timezoneId: "Australia/Brisbane" }),
      app,
    },
  ],
  workers: 1,
  timeout: 120_000,
  actionTimeout: 30_000,
  // How long a check waits for what it expects. A deployed preview's database can take a few seconds.
  assertionTimeout: 10_000,
  reporters: ["list", "junit"],
  video: "retain-on-failure",
} satisfies E2EConfig
