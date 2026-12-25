import { type ReactNode, useId, useState } from "react"
import { Button } from "./ui/button"

interface PreviewListProps<A> {
  readonly items: ReadonlyArray<A>
  readonly label: string
  /** How many show before the Parent asks for the rest. */
  readonly shown: number
  /** What the items are, for the buttons: "movies" makes "Show all 12 movies". */
  readonly noun?: string
  readonly children: (item: A, index: number) => ReactNode
}

/** A ruled list that starts short. */
export function PreviewList<A>({ items, label, shown, noun = "", children }: PreviewListProps<A>) {
  const [isExpanded, setIsExpanded] = useState(false)
  const id = useId()

  return (
    <>
      <ol id={id} className="divide-y border-y" aria-label={label}>
        {(isExpanded ? items : items.slice(0, shown)).map(children)}
      </ol>
      {items.length > shown ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          aria-expanded={isExpanded}
          aria-controls={id}
          onClick={() => setIsExpanded(!isExpanded)}
        >
          {(isExpanded ? `Show fewer ${noun}` : `Show all ${items.length} ${noun}`).trim()}
        </Button>
      ) : null}
    </>
  )
}
