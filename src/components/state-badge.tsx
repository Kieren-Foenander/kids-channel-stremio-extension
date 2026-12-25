import { cn } from "~/lib/cn"

interface StateBadgeProps {
  readonly children: string
  /** What is on air is filled red. Every other state is an outline. */
  readonly isCurrent?: boolean
  readonly className?: string
}

export function StateBadge({ children, isCurrent = false, className }: StateBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center px-1.5 py-0.5 text-[0.65rem] font-bold tracking-[0.06em] uppercase",
        isCurrent ? "rounded-full bg-signal px-2 text-signal-foreground" : "rounded-[3px] border text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  )
}
