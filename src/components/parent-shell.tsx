import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Link, Outlet } from "@tanstack/react-router"
import { type FormEvent, type MouseEvent, useId, useState } from "react"
import { type Destination, SESSION_STATES, testIds } from "~/domain/test-ids"
import { lock, unlock } from "~/functions/api"
import { ask, messageFor } from "~/lib/ask"
import { isPin } from "~/lib/checks"
import { HouseholdContext } from "~/lib/household"
import { closeSession, openSession } from "~/lib/session"
import { chooseTheme, storedTheme, type Theme, THEMES, themeFrom } from "~/lib/theme"
import { useSession } from "~/lib/use-session"
import { DonationLink } from "./donation-link"
import { PinField } from "./field"
import { NarrowPage } from "./page"
import { Button, buttonClass } from "./ui/button"
import { NativeSelect } from "./ui/native-select"

/** What is around every page of a Household: the PIN screen until it is unlocked, and then the index. */

const DESTINATIONS = [
  { id: "overview", to: "/households/$secret", label: "Overview" },
  { id: "add-programmes", to: "/households/$secret/add-programmes", label: "Add Programmes" },
  { id: "approved-library", to: "/households/$secret/approved-library", label: "Approved Library" },
  { id: "tv-channel", to: "/households/$secret/tv-channel", label: "TV Channels" },
  { id: "movie-channel", to: "/households/$secret/movie-channel", label: "Movie Channels" },
  { id: "settings", to: "/households/$secret/settings", label: "Settings" },
] as const satisfies ReadonlyArray<{ readonly id: Destination; readonly to: string; readonly label: string }>

const THEME_LABELS = { system: "System", light: "Light", dark: "Dark" } as const satisfies Record<Theme, string>

export function ParentShell({ secret }: { readonly secret: string }) {
  const { data: session, error, isPending } = useSession(secret)

  if (isPending) {
    return (
      <NarrowPage ident="Parent Page" title="Checking secure access…" aria-busy data-testid={testIds.unlock.screen} data-state={SESSION_STATES.checking} />
    )
  }

  if (session?.state === "deleted") return <DeletedPage />

  // Failing to ask is no reason to lock a page that is open: only the server's own answer is.
  return session?.state === "open" ? (
    <OpenPage secret={secret} />
  ) : (
    <UnlockPage
      secret={secret}
      hasEnded={session?.state === "ended"}
      problem={error ? "Parent access could not be checked. Try again." : ""}
    />
  )
}

function DeletedPage() {
  return (
    <NarrowPage ident="Kids Channels" title="Household deleted" data-testid={testIds.deleted.screen}>
      <p className="mt-2 leading-relaxed text-muted-foreground">
        The Household, all Channel state, Parent access, and synced addon access have been permanently removed.
      </p>
      <Link className={buttonClass({ size: "lg", className: "mt-6 w-fit" })} to="/">
        Create a new Household
      </Link>
    </NarrowPage>
  )
}

interface UnlockPageProps {
  readonly secret: string
  readonly hasEnded: boolean
  readonly problem: string
}

function UnlockPage({ secret, hasEnded, problem }: UnlockPageProps) {
  const queryClient = useQueryClient()
  const [pin, setPin] = useState("")
  const [isRefused, setIsRefused] = useState(false)

  const attempt = useMutation({
    mutationFn: () => ask(unlock({ data: { secret, pin } })),
    onSuccess: ({ endsAt }) => openSession(queryClient, secret, endsAt),
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setIsRefused(!isPin(pin))

    if (isPin(pin)) attempt.mutate()
  }

  const failure = attempt.error ? messageFor(attempt.error, "Parent access is temporarily unavailable. Try again.") : problem

  return (
    <NarrowPage
      ident="Parent Page"
      title={hasEnded ? "Your Parent session expired" : "Unlock your Household"}
      data-testid={testIds.unlock.screen}
      data-state={hasEnded ? SESSION_STATES.ended : SESSION_STATES.locked}
    >
      <p className="mt-2 leading-relaxed text-muted-foreground">
        {hasEnded
          ? "For your security, access ends after one hour. Enter your PIN to return to the page you were using."
          : "Enter your six-digit PIN to manage this Household. There is no forgotten-PIN or account recovery flow."}
      </p>
      <form className="mt-8 grid gap-5 rounded-[4px] border bg-card p-6" noValidate onSubmit={submit}>
        <PinField
          label="Parent PIN"
          error={isRefused ? "Enter your six-digit PIN." : failure}
          value={pin}
          className="h-12 text-xl"
          testId={testIds.unlock.pin}
          onChange={(value) => {
            setPin(value)
            setIsRefused(false)

            if (attempt.isError) attempt.reset()
          }}
        />
        <Button type="submit" size="lg" className="w-full" data-testid={testIds.unlock.submit} disabled={attempt.isPending}>
          {attempt.isPending ? "Unlocking…" : "Unlock Household"}
        </Button>
      </form>
    </NarrowPage>
  )
}

function OpenPage({ secret }: { readonly secret: string }) {
  const queryClient = useQueryClient()
  const [needsRestart, setNeedsRestart] = useState(false)
  const [theme, setTheme] = useState(storedTheme)

  const leave = useMutation({
    mutationFn: () => lock(),
    onSuccess: () => closeSession(queryClient, secret, "locked"),
  })

  const controls = (
    <Controls
      theme={theme}
      onTheme={(chosen) => {
        setTheme(chosen)
        chooseTheme(chosen)
      }}
      isLocking={leave.isPending}
      onLock={() => leave.mutate()}
    />
  )

  return (
    <div className="min-h-screen">
      <aside
        data-testid={testIds.nav.sidebar}
        className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col border-r bg-background py-6 min-[801px]:flex"
      >
        <div className="px-4">
          <Brand />
        </div>
        <div className="mt-8 flex-1 px-3">
          <Navigation secret={secret} />
        </div>
        <div className="mt-6 grid gap-4 px-4">{controls}</div>
      </aside>

      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background px-4 min-[801px]:hidden">
        <Brand />
        <details className="relative">
          <summary
            data-testid={testIds.nav.openMenu}
            className="flex h-9 cursor-pointer list-none items-center rounded-[3px] border border-input px-3 text-sm font-medium select-none [&::-webkit-details-marker]:hidden"
          >
            Menu
          </summary>
          <div
            data-testid={testIds.nav.menu}
            className="absolute top-11 right-0 grid max-h-[calc(100vh-5rem)] w-64 max-w-[calc(100vw-2rem)] gap-4 overflow-y-auto rounded-[4px] border bg-card p-4 shadow-xl"
          >
            <Navigation secret={secret} />
            <div className="grid gap-4 border-t pt-4">{controls}</div>
          </div>
        </details>
      </header>

      <main id="main" className="min-[801px]:pl-60">
        <div className="mx-auto w-full max-w-4xl px-4 py-8 min-[801px]:px-10 min-[801px]:py-12">
          {leave.isError ? (
            <p className="mb-4 text-sm font-medium text-destructive" role="alert">
              The Parent Page could not be locked. Try again.
            </p>
          ) : null}
          {needsRestart ? <RestartNotice onDismiss={() => setNeedsRestart(false)} /> : null}
          <HouseholdContext value={{ secret, announceRestart: () => setNeedsRestart(true) }}>
            <Outlet />
          </HouseholdContext>
        </div>
      </main>
    </div>
  )
}

function RestartNotice({ onDismiss }: { readonly onDismiss: () => void }) {
  return (
    <aside
      data-testid={testIds.notice.restart}
      className="mb-8 flex flex-col gap-3 rounded-[4px] border border-warning-border bg-warning-bg p-4 text-warning-text sm:flex-row sm:items-center sm:justify-between"
      aria-label="Stremio restart notice"
    >
      <div>
        <strong className="text-sm font-semibold">Restart Stremio to see this change</strong>
        <p className="mt-1 text-sm leading-relaxed">
          Fully close and reopen Stremio to refresh the Channel. Current playback is not interrupted.
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
    </aside>
  )
}

function Brand() {
  return (
    <p className="flex items-center gap-2 text-[0.95rem] font-bold tracking-[-0.01em]">
      <span className="size-2.5 rounded-[2px] bg-signal" aria-hidden="true" />
      Kids Channels
    </p>
  )
}

const closeMenu = (event: MouseEvent) => event.currentTarget.closest("details")?.removeAttribute("open")

function Navigation({ secret }: { readonly secret: string }) {
  return (
    <nav aria-label="Parent Page">
      <ul className="grid gap-0.5">
        {DESTINATIONS.map(({ id, to, label }) => (
          <li key={id}>
            <Link
              to={to}
              params={{ secret }}
              activeOptions={{ exact: id === "overview", includeSearch: false }}
              data-testid={testIds.nav.link(id)}
              onClick={closeMenu}
              className="relative block rounded-[3px] px-3 py-2 text-sm font-medium text-muted-foreground transition-colors before:absolute before:top-1/2 before:left-0 before:h-4 before:w-0.5 before:-translate-y-1/2 before:rounded-full before:bg-transparent hover:bg-muted hover:text-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:before:bg-signal"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

interface ControlsProps {
  readonly theme: Theme
  readonly onTheme: (theme: Theme) => void
  readonly isLocking: boolean
  readonly onLock: () => void
}

function Controls({ theme, onTheme, isLocking, onLock }: ControlsProps) {
  const id = useId()

  return (
    <>
      <div>
        <label htmlFor={id} className="mb-1.5 block text-xs font-semibold text-muted-foreground">
          Theme
        </label>
        <NativeSelect id={id} value={theme} data-testid={testIds.nav.theme} onChange={(event) => onTheme(themeFrom(event.target.value))}>
          {THEMES.map((each) => (
            <option key={each} value={each}>
              {THEME_LABELS[each]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Button variant="outline" className="w-full" data-testid={testIds.nav.lock} disabled={isLocking} onClick={onLock}>
        {isLocking ? "Locking…" : "Lock Parent Page"}
      </Button>
      <DonationLink />
    </>
  )
}
