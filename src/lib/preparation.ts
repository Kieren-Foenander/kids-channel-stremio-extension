import type { Preparation } from "./queries"

type Item = Preparation["items"][number]

/** Migration 0023 lists the states an item can have. */
const ITEM_LABELS: ReadonlyMap<string, string> = new Map([
  ["queued", "Queued"],
  ["trying", "Trying"],
  ["downloading", "Downloading"],
  ["ready", "Ready"],
  ["unavailable", "Unavailable"],
  ["cancelled", "Stopped"],
])

export const preparationItemLabel = ({ status }: Pick<Item, "status">) => ITEM_LABELS.get(status) ?? status

/** The run in a word, from how its programmes for this Channel ended. */
export const preparationLabel = ({ isActive, items }: { readonly isActive: boolean; readonly items: ReadonlyArray<Pick<Item, "status">> }) => {
  if (isActive) return "Preparing"

  if (items.every((item) => item.status === "ready")) return "Up to date"

  return items.some((item) => item.status === "cancelled") ? "Refreshing" : "Retry pending"
}

export const preparationCounts = (items: ReadonlyArray<Pick<Item, "status">>) => {
  const count = (...statuses: ReadonlyArray<Item["status"]>) => items.filter((item) => statuses.includes(item.status)).length

  return { ready: count("ready"), downloading: count("downloading"), trying: count("queued", "trying"), unavailable: count("unavailable") }
}
