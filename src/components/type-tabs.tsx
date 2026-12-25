import type { KeyboardEvent } from "react"
import type { ProgrammeType } from "~/domain/content"
import { testIds } from "~/domain/test-ids"

const TYPES = ["show", "movie"] as const satisfies ReadonlyArray<ProgrammeType>

const nextTab = (key: string, current: ProgrammeType): ProgrammeType | null => {
  if (key === "Home") return "show"

  if (key === "End") return "movie"

  if (key !== "ArrowLeft" && key !== "ArrowRight") return null

  return current === "show" ? "movie" : "show"
}

interface TypeTabsProps {
  /** Names the tabs, and the panel they control, for assistive technology. */
  readonly id: string
  readonly label: string
  readonly selected: ProgrammeType
  readonly counts: Readonly<Record<ProgrammeType, number>>
  readonly onSelect: (type: ProgrammeType) => void
}

export const tabPanel = (id: string, selected: ProgrammeType) =>
  ({ id: `${id}-panel`, role: "tabpanel", "aria-labelledby": `${id}-${selected}` }) as const

/** Shows or movies. The arrow keys, Home and End move between them. */
export function TypeTabs({ id, label, selected, counts, onSelect }: TypeTabsProps) {
  const move = (event: KeyboardEvent) => {
    const next = nextTab(event.key, selected)

    if (!next) return

    event.preventDefault()
    onSelect(next)
    document.getElementById(`${id}-${next}`)?.focus()
  }

  return (
    <div className="flex gap-1 border-b" role="tablist" aria-label={label}>
      {TYPES.map((type) => (
        <button
          key={type}
          id={`${id}-${type}`}
          type="button"
          role="tab"
          tabIndex={type === selected ? 0 : -1}
          aria-selected={type === selected}
          aria-controls={`${id}-panel`}
          data-testid={testIds.typeTabs.tab(type)}
          data-value={counts[type]}
          onKeyDown={move}
          onClick={() => onSelect(type)}
          className="relative -mb-px px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-transparent hover:text-foreground aria-selected:text-foreground aria-selected:after:bg-signal"
        >
          {type === "show" ? "Shows" : "Movies"}{" "}
          <span className="ml-1.5 rounded-[3px] bg-muted px-1.5 py-0.5 font-mono text-[0.7rem] font-medium">{counts[type]}</span>
        </button>
      ))}
    </div>
  )
}
