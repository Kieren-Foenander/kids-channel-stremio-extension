import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { DonationLink } from "~/components/donation-link"
import { PinField } from "~/components/field"
import { Ident } from "~/components/ident"
import { Button } from "~/components/ui/button"
import { testIds } from "~/domain/test-ids"
import { createHousehold } from "~/functions/api"
import { ask, messageFor } from "~/lib/ask"
import { isPin } from "~/lib/checks"
import { openSession } from "~/lib/session"

export const Route = createFileRoute("/")({ component: CreateHouseholdPage })

function CreateHouseholdPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [pin, setPin] = useState("")
  const [isRefused, setIsRefused] = useState(false)

  const create = useMutation({
    mutationFn: () => ask(createHousehold({ data: { pin } })),
    onSuccess: async ({ secret, endsAt }) => {
      await openSession(queryClient, secret, endsAt)

      return navigate({ to: "/households/$secret/onboarding", params: { secret } })
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setIsRefused(!isPin(pin))

    if (isPin(pin)) create.mutate()
  }

  return (
    <main id="main" className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-4 py-16">
      <header className="mb-8">
        <div className="mb-3 flex">
          <Ident>Kids Channels</Ident>
        </div>
        <h1 className="max-w-[18ch] text-[clamp(2rem,7vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em] text-balance">
          Create your Household
        </h1>
        <p className="mt-3 max-w-[43rem] leading-relaxed text-muted-foreground">
          Set up one parent-curated TV Channel and Movie Channel for Stremio.
        </p>
      </header>
      <form className="grid gap-5 rounded-[4px] border bg-card p-6" noValidate onSubmit={submit}>
        <PinField
          label="Choose a six-digit Parent PIN"
          help="Use digits only. You will need this PIN whenever you manage your Household."
          error={
            isRefused
              ? "Enter exactly six digits."
              : messageFor(create.error, "Household creation is temporarily unavailable. Try again.")
          }
          value={pin}
          isNew
          className="h-12 text-xl"
          testId={testIds.create.pin}
          onChange={(value) => {
            setPin(value)
            setIsRefused(false)

            if (create.isError) create.reset()
          }}
        />
        <aside
          className="rounded-[4px] border border-warning-border bg-warning-bg p-4 text-sm leading-relaxed text-warning-text"
          aria-label="Important recovery information"
        >
          <strong className="font-semibold">Keep your PIN safe.</strong> It cannot be recovered if you lose it.
        </aside>
        <Button type="submit" size="lg" className="w-full" data-testid={testIds.create.submit} disabled={create.isPending}>
          {create.isPending ? "Creating Household…" : "Create Household"}
        </Button>
      </form>
      <div className="mt-6 flex justify-center">
        <DonationLink />
      </div>
    </main>
  )
}
