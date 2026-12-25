import { cn } from "~/lib/cn"

export function Skeleton({ className }: { readonly className: string }) {
  return <div className={cn("animate-pulse rounded-md bg-muted", className)} />
}
