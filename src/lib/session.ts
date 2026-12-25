import type { QueryClient } from "@tanstack/react-query"

/** Whether a Parent has unlocked the page. The server decides; this remembers what it last said. */
export type Session =
  | { readonly state: "open"; readonly endsAt: number }
  | { readonly state: "locked" }
  /** It was open on this page before, so the Parent is told why the PIN is asked again. */
  | { readonly state: "ended" }
  | { readonly state: "deleted" }

const SESSIONS = "session"

export const sessionKey = (secret: string) => [SESSIONS, secret] as const

/** The session after the server has answered when it ends, or null for none. */
export const sessionAfter = (before: Session | undefined, endsAt: number | null): Session => {
  if (endsAt !== null) return { state: "open", endsAt }

  return { state: before?.state === "open" || before?.state === "ended" ? "ended" : "locked" }
}

const setSession = (queryClient: QueryClient, secret: string, session: Session) =>
  queryClient.setQueryData<Session>(sessionKey(secret), session)

/**
 * Opens the page after the server took the PIN. A check that was under way knows only the session from
 * before, so its answer is not waited for.
 */
export const openSession = async (queryClient: QueryClient, secret: string, endsAt: number) => {
  await queryClient.cancelQueries({ queryKey: sessionKey(secret) })
  setSession(queryClient, secret, { state: "open", endsAt })
}

/** A call was refused because the session is over, so every page that was open asks for the PIN. */
export const endSessions = (queryClient: QueryClient) => {
  queryClient.setQueriesData<Session>({ queryKey: [SESSIONS] }, (session) =>
    session?.state === "open" ? { state: "ended" } : session,
  )
}

/** Drops everything loaded with the session, and says why it is over. */
export const closeSession = async (queryClient: QueryClient, secret: string, state: "locked" | "deleted") => {
  await queryClient.cancelQueries()
  setSession(queryClient, secret, { state })
  queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== SESSIONS })
}
