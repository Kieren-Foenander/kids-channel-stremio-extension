import { createFileRoute } from "@tanstack/react-router"
import { InstallationDetails } from "~/components/installation-details"
import { PageHeader } from "~/components/page"
import { DeletionSetting, PinSetting, TorBoxSetting } from "~/components/settings-sections"

export const Route = createFileRoute("/households/$secret/settings")({ component: SettingsPage })

function SettingsPage() {
  const { secret } = Route.useParams()

  return (
    <div className="grid gap-12">
      <PageHeader ident="Parent Page" title="Settings" description="Manage installation, streaming, and secure Parent access." />

      <section id="installation" className="scroll-mt-4">
        <div className="mb-4">
          <h2 className="text-xl font-semibold tracking-[-0.01em]">Install your Household addon</h2>
          <p className="mt-1 max-w-[46rem] text-sm leading-relaxed text-muted-foreground">
            Use the same private installation details on the Stremio account shared by your Household devices.
          </p>
        </div>
        <InstallationDetails secret={secret} />
      </section>

      <TorBoxSetting />
      <PinSetting />
      <DeletionSetting />
    </div>
  )
}
