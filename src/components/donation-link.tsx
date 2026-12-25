import { Coffee } from "lucide-react"

export function DonationLink() {
  return (
    <a
      href="https://buymeacoffee.com/kieren.foenander"
      target="_blank"
      rel="noreferrer"
      className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
    >
      <Coffee className="size-3.5" aria-hidden="true" />
      Buy me a coffee
    </a>
  )
}
