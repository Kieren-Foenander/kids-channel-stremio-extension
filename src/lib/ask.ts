import type { Outcome } from "~/functions/api"

/** The server refused a call and said why, in words for the Parent. */
export class RefusedError extends Error {
  override readonly name = "RefusedError"
  readonly isLocked: boolean

  constructor(message: string, isLocked: boolean) {
    super(message)
    this.isLocked = isLocked
  }
}

/** The value of a call's answer. Throws when the server refused it, which is what React Query looks for. */
export const ask = async <A>(answer: Promise<Outcome<A>>): Promise<A> => {
  const outcome = await answer

  if (!outcome.ok) throw new RefusedError(outcome.message, outcome.isLocked)

  return outcome.value
}

/** What to tell the Parent. Anything but a refusal has a message for developers, such as "Failed to fetch". */
export const messageFor = (error: Error | null, fallback: string): string => {
  if (error === null) return ""

  return error instanceof RefusedError ? error.message : fallback
}

type Answered<O> = O extends { readonly ok: true; readonly value: infer A } ? A : never

/** What a server function answers when it is not refused. */
export type Answer<F extends (...args: never) => Promise<{ readonly ok: boolean }>> = Answered<Awaited<ReturnType<F>>>
