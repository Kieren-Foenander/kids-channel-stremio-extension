import { type ReactNode, useState } from "react"
import { testIds } from "~/domain/test-ids"
import { installationLinks } from "~/lib/installation"
import { Button, buttonClass } from "./ui/button"

interface InstallationDetailsProps {
  readonly secret: string
  readonly isNumbered?: boolean
  /** Where to go once everything is saved. */
  readonly next?: ReactNode
}

export function InstallationDetails({ secret, isNumbered = false, next }: InstallationDetailsProps) {
  const [status, setStatus] = useState("")
  const links = installationLinks(window.location.origin, secret)

  const copy = async (address: string, message: string) => {
    try {
      await navigator.clipboard.writeText(address)
      setStatus(message)
    } catch {
      setStatus("Copy failed. Select and copy the URL shown above.")
    }
  }

  return (
    <>
      <div className="grid divide-y overflow-hidden rounded-[4px] border bg-card md:grid-cols-3 md:divide-x md:divide-y-0">
        <Step number={isNumbered ? "01" : null} heading="Install in Stremio">
          <p className="text-sm leading-relaxed text-muted-foreground">
            On a desktop, sign in to the Stremio account used by your Household devices, then open the installer.
          </p>
          <p className="rounded-[3px] bg-muted p-3 text-sm leading-relaxed">
            <strong className="font-semibold">Using a phone?</strong> Complete installation on desktop. Mobile browsers may not open Stremio
            correctly.
          </p>
          <a
            className={buttonClass({ className: "mt-auto w-full" })}
            href={links.install}
            data-testid={testIds.installation.install}
            onClick={() => setStatus("Opening Stremio. Complete installation there; this page cannot verify success.")}
          >
            Install in Stremio
          </a>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Opening Stremio does not prove installation succeeded. Confirm the addon inside Stremio.
          </p>
        </Step>

        <Step number={isNumbered ? "02" : null} heading="Manifest URL">
          <p className="text-sm leading-relaxed text-muted-foreground">
            If the installer does not open, copy this manifest URL into Stremio on desktop.
          </p>
          <Address>{links.manifest}</Address>
          <Button variant="outline" className="mt-auto w-full" onClick={() => void copy(links.manifest, "Manifest URL copied.")}>
            Copy manifest URL
          </Button>
        </Step>

        <Step number={isNumbered ? "03" : null} heading="Private Parent Page URL">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Bookmark this private URL. It is the only way back to your Household and cannot be recovered.
          </p>
          <Address>{links.parentPage}</Address>
          <Button
            variant="outline"
            className="mt-auto w-full"
            onClick={() => void copy(links.parentPage, "Private Parent Page URL copied.")}
          >
            Copy Parent Page URL
          </Button>
          {next}
        </Step>
      </div>
      <p className="mt-4 min-h-5 text-sm font-medium text-accent" role="status">
        {status}
      </p>
    </>
  )
}

function Address({ children }: { readonly children: string }) {
  return <code className="block rounded-[3px] bg-muted p-2.5 font-mono text-xs leading-relaxed break-all select-all">{children}</code>
}

interface StepProps {
  readonly number: string | null
  readonly heading: string
  readonly children: ReactNode
}

function Step({ number, heading, children }: StepProps) {
  return (
    <section className="flex min-w-0 flex-col gap-3 p-5">
      {number ? (
        <span className="font-mono text-sm font-bold text-signal" aria-hidden="true">
          {number}
        </span>
      ) : null}
      <h2 className="text-base font-semibold">{heading}</h2>
      {children}
    </section>
  )
}
