import { cva, type VariantProps } from "class-variance-authority"
import type { ComponentProps } from "react"
import { cn } from "~/lib/cn"

const variants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-[3px] border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        outline: "border-input bg-transparent hover:bg-muted hover:text-foreground dark:bg-input/20 dark:hover:bg-input/40",
        ghost: "hover:bg-muted hover:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
      },
      size: {
        default: "h-9 gap-1.5 px-3",
        sm: "h-7 gap-1 px-2.5 text-[0.8rem]",
        lg: "h-11 gap-1.5 px-4 text-base",
        icon: "size-7",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
)

interface Look extends VariantProps<typeof variants> {
  readonly className?: string
}

/** Button styling for elements that are not buttons, such as links. */
export const buttonClass = ({ variant, size, className }: Look = {}) => cn(variants({ variant, size }), className)

export function Button({ variant, size, className, type = "button", ...props }: ComponentProps<"button"> & Look) {
  return <button type={type} className={buttonClass({ variant, size, className })} {...props} />
}
