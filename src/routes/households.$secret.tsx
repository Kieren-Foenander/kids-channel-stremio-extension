import { createFileRoute } from "@tanstack/react-router"
import { ParentShell } from "~/components/parent-shell"

export const Route = createFileRoute("/households/$secret")({ component: HouseholdLayout })

function HouseholdLayout() {
  const { secret } = Route.useParams()

  // Another Household has its own restart notice and PIN form.
  return <ParentShell key={secret} secret={secret} />
}
