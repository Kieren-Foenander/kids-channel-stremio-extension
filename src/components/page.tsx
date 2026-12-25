import type { ComponentProps, ReactNode } from "react"
import { Ident } from "./ident"

interface PageHeaderProps {
  readonly ident: string
  readonly title: string
  readonly description: string
}

export function PageHeader({ ident, title, description }: PageHeaderProps) {
  return (
    <header className="mb-8">
      <div className="mb-3 flex">
        <Ident>{ident}</Ident>
      </div>
      <h1
        id="page-heading"
        className="max-w-[24ch] text-[clamp(1.75rem,4vw,2.5rem)] leading-[1.08] font-semibold tracking-[-0.02em] text-balance"
      >
        {title}
      </h1>
      <p className="mt-2 max-w-[68ch] leading-relaxed text-muted-foreground">{description}</p>
    </header>
  )
}

interface NarrowPageProps extends ComponentProps<"main"> {
  readonly ident: string
  readonly title: string
  readonly children?: ReactNode
}

/** A page with one thing on it, such as the PIN screen, in the middle of the window. */
export function NarrowPage({ ident, title, children, ...props }: NarrowPageProps) {
  return (
    <main id="main" className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-16" {...props}>
      <div className="mb-3 flex">
        <Ident>{ident}</Ident>
      </div>
      <h1 className="text-[clamp(1.75rem,6vw,2.5rem)] leading-[1.08] font-semibold tracking-[-0.02em] text-balance">{title}</h1>
      {children}
    </main>
  )
}
