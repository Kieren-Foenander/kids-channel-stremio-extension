import { Effect } from "effect"
import * as Addon from "./server/addon"
import * as Clips from "./server/clips"
import * as Page from "./server/page"
import * as Preparation from "./server/preparation"
import { runtime } from "./server/runtime"
import type { App } from "./server/services"
import * as Upkeep from "./server/upkeep"

export { TvSchedulePreparationWorkflow } from "./server/preparation-workflow"

/**
 * Worker entry. Behind one hostname:
 *   /addons/<secret>/*   what Stremio asks for (src/server/addon.ts)
 *   /assets/*.mp4        the app's own two clips, which older installs know at these addresses
 *   everything else      the Parent Page (TanStack Start)
 *
 * The cron triggers in alchemy.run.ts call `scheduled`.
 */

const CLIPS = new Map<string, Clips.Clip>([
  ["/assets/movie-sign-off.mp4", "movie-sign-off"],
  ["/assets/programme-unavailable-v2.mp4", "programme-unavailable"],
])

const answer = (request: Request) => {
  const { pathname } = new URL(request.url)
  const clip = CLIPS.get(pathname)

  if (pathname.startsWith(Addon.ADDON_PREFIX)) return Addon.handle(request)

  return clip ? Clips.serve(clip, request, { isKept: true }) : Page.handle(request)
}

const DAILY = "0 3 * * *"

const attempt = <A, E>(what: string, job: Effect.Effect<A, E, App>) =>
  Effect.catchCause(job, (cause) => Effect.logError(`${what} failed`, cause))

export default {
  fetch: (request) => runtime.runPromise(answer(request)),
  // Each job is tried on its own, so one that fails does not stop the others.
  async scheduled({ cron }) {
    await runtime.runPromise(
      cron === DAILY
        ? attempt("Dropping old rows", Upkeep.dropOldRows)
        : Effect.all([
            attempt("Preparing Households", Preparation.ensureAll),
            attempt("Looking for new episodes", Upkeep.findNewEpisodes),
            attempt("Tidying torrents", Upkeep.tidyTorrents),
          ]),
    )
  },
} satisfies ExportedHandler
