import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

/** Joins class names. Where two set the same thing, the later one wins. */
export const cn = (...classes: ReadonlyArray<ClassValue>) => twMerge(clsx(classes))
