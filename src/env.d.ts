import type { WebsiteEnv } from "../alchemy.run"

// What `env` from "cloudflare:workers" holds: the bindings alchemy.run.ts gives the Worker.
declare global {
  namespace Cloudflare {
    interface Env extends WebsiteEnv {
      /** The built client files and public/. Alchemy adds this binding to every site it builds with Vite. */
      ASSETS: Fetcher
    }
  }

  interface Env extends Cloudflare.Env {}
}
