import type { ComponentProps } from "react"

export function NativeSelect(props: Omit<ComponentProps<"select">, "className">) {
  return (
    <select
      className="h-9 w-full rounded-sm border border-input bg-transparent px-2.5 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
      {...props}
    />
  )
}
