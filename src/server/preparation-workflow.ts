import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers"
import * as Preparation from "./preparation"
import { runtime } from "./runtime"

export interface PreparationParams {
  readonly runId: string
  readonly householdId: string
}

/** More than eight hours of downloads on five Channels need, so a fault cannot keep a run going for ever. */
const MOST_ROUNDS = 500

/**
 * Goes through a Preparation Run, sleeping between rounds. The state is in the database: a step
 * answers only what the next one needs, and never the TorBox token, because Cloudflare stores the answer.
 */
export class TvSchedulePreparationWorkflow extends WorkflowEntrypoint<Cloudflare.Env, PreparationParams> {
  override async run({ payload }: Readonly<WorkflowEvent<PreparationParams>>, step: WorkflowStep): Promise<void> {
    try {
      for (let round = 1; round <= MOST_ROUNDS; round += 1) {
        const { isDone, waitMs } = await step.do(
          `round ${round}`,
          { retries: { limit: 3, delay: "10 seconds", backoff: "exponential" }, timeout: "10 minutes" },
          async () => ({ ...(await runtime.runPromise(Preparation.attemptDue(payload))) }),
        )

        if (isDone) return

        if (waitMs > 0) await step.sleep(`wait after round ${round}`, waitMs)
      }

      // Otherwise it would count as under way, and keep another from starting, until its deadline.
      await step.do("give up", () => runtime.runPromise(Preparation.fail(payload.runId)))
    } catch (error) {
      await step.do("record the failure", () => runtime.runPromise(Preparation.fail(payload.runId)))

      throw error
    }
  }
}
