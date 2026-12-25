import { createFileRoute, Link } from "@tanstack/react-router"
import { DonationLink } from "~/components/donation-link"
import { Ident } from "~/components/ident"
import { InstallationDetails } from "~/components/installation-details"
import { SESSION_STATES, testIds } from "~/domain/test-ids"
import { useSession } from "~/lib/use-session"

/** Outside the layout of the other pages: a Household that was just made is not asked for its PIN. */
export const Route = createFileRoute("/households/$secret_/onboarding")({ component: OnboardingPage })

const MESSAGES = {
  checking: "Confirming secure Parent session…",
  open: "Parent session confirmed for one hour.",
  locked: "Your Parent session could not be confirmed. Open the Parent Page and enter your PIN.",
} as const

function OnboardingPage() {
  const { secret } = Route.useParams()
  const { data: session, isPending } = useSession(secret)
  const known = session?.state === "open" ? "open" : "locked"
  const state = isPending ? "checking" : known

  return (
    <main id="main" className="mx-auto min-h-screen w-full max-w-5xl px-4 py-10 sm:py-16">
      <header className="mb-8">
        <div className="mb-3 flex">
          <Ident>Household created</Ident>
        </div>
        <h1 className="max-w-[20ch] text-[clamp(1.75rem,5vw,2.75rem)] leading-[1.08] font-semibold tracking-[-0.02em] text-balance">
          Save your details, then install
        </h1>
        <p className="mt-2 max-w-[68ch] leading-relaxed text-muted-foreground">
          Your Parent session is ready. You do not need to enter your PIN again.
        </p>
        <span
          className="mt-3 inline-block text-sm font-medium text-accent"
          role="status"
          data-testid={testIds.onboarding.session}
          data-state={SESSION_STATES[state]}
        >
          {MESSAGES[state]}
        </span>
      </header>

      <section className="mb-8 rounded-[4px] border border-warning-border bg-warning-bg p-4 text-warning-text sm:p-5">
        <h2 className="text-base font-semibold">Save both private details now</h2>
        <p className="mt-1 text-sm leading-relaxed">
          Neither your six-digit PIN nor your private Household URL can be recovered. Store the PIN safely and bookmark the Parent Page
          URL.
        </p>
      </section>

      <InstallationDetails
        secret={secret}
        isNumbered
        next={
          <Link
            className="w-fit font-medium text-accent underline-offset-4 hover:underline"
            to="/households/$secret"
            params={{ secret }}
            data-testid={testIds.onboarding.continue}
          >
            Continue to Parent Page
          </Link>
        }
      />
      <div className="mt-10">
        <DonationLink />
      </div>
    </main>
  )
}
