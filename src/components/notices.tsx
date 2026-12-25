import type { UseQueryResult } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { STATUS_STATES, testIds } from "~/domain/test-ids"
import { messageFor } from "~/lib/ask"
import { cn } from "~/lib/cn"
import { Button } from "./ui/button"

/** What the pages say about how something went. */

interface ErrorNoteProps {
  readonly children: string
  readonly "data-testid"?: string
}

export function ErrorNote({ children, "data-testid": testId }: ErrorNoteProps) {
  if (children === "") return null

  return (
    <p
      className="rounded-[4px] border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive"
      role="alert"
      data-testid={testId}
    >
      {children}
    </p>
  )
}

interface Status {
  readonly state: keyof typeof STATUS_STATES
  readonly message: string
}

export const NO_STATUS: Status = { state: "none", message: "" }

export const done = (message: string): Status => ({ state: "done", message })

export const failed = (message: string): Status => ({ state: "failed", message })

/**
 * What the last change did. It is always there, empty, so a screen reader notices when it is filled. It
 * stays in view on a long page, because the button that made the change can be far from it.
 */
export function StatusLine({ state, message }: Status) {
  const isFailed = state === "failed"

  return (
    <p
      className={cn(
        "min-h-5 text-sm font-medium",
        isFailed ? "text-destructive" : "text-accent",
        message !== "" && "sticky top-16 bottom-4 z-10 rounded-[4px] border bg-card px-4 py-3 min-[801px]:top-4",
      )}
      role={isFailed ? "alert" : "status"}
      data-testid={testIds.notice.status}
      data-state={STATUS_STATES[state]}
    >
      {message}
    </p>
  )
}

interface PanelProps {
  readonly title: string
  readonly children: ReactNode
  readonly role?: "alert"
  readonly "data-testid"?: string
}

export function Panel({ title, children, ...props }: PanelProps) {
  return (
    <section className="rounded-[4px] border bg-card p-5" {...props}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

interface LoadedProps<A> {
  readonly query: Pick<UseQueryResult<A, Error>, "data" | "error" | "isError" | "isFetching" | "refetch">
  readonly whilePending: ReactNode
  readonly title: string
  readonly fallback: string
  readonly children: (data: A) => ReactNode
}

/** Shows what was loaded, and keeps showing it when loading it again fails. */
export function Loaded<A>({ query, whilePending, title, fallback, children }: LoadedProps<A>) {
  if (query.data === undefined) {
    if (!query.isError) return whilePending

    return (
      <Panel title={title} role="alert">
        <p className="mt-1 text-sm text-muted-foreground">{messageFor(query.error, fallback)}</p>
        <Button variant="outline" className="mt-4" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Try again
        </Button>
      </Panel>
    )
  }

  return (
    <>
      <ErrorNote>{query.isError ? "This could not be refreshed, so it may be out of date." : ""}</ErrorNote>
      {children(query.data)}
    </>
  )
}
