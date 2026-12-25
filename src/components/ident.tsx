import type { ReactNode } from "react"

/** The channel bug: a small red block with wide white capitals, as on a screen. It labels Channels and types. */
export function Ident({ children }: { readonly children: ReactNode }) {
  return (
    <span className="inline-flex w-fit items-center rounded-[3px] bg-signal px-1.5 py-1 text-[0.65rem] leading-none font-extrabold tracking-[0.08em] text-signal-foreground uppercase [font-stretch:125%]">
      {children}
    </span>
  )
}
