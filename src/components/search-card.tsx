import type { Title } from "~/domain/content"
import { APPROVAL_STATES, testIds } from "~/domain/test-ids"
import { approve } from "~/functions/api"
import { messageFor } from "~/lib/ask"
import { titleDetails } from "~/lib/format"
import { useHousehold } from "~/lib/household"
import { useChange, useChannels } from "~/lib/queries"
import { Poster } from "./poster"
import { StateBadge } from "./state-badge"
import { Button } from "./ui/button"

interface SearchCardProps {
  readonly title: Title
  readonly isApproved: boolean
  readonly onApproved: () => void
  readonly onDetails: () => void
}

export function SearchCard({ title, isApproved, onApproved, onDetails }: SearchCardProps) {
  const details = titleDetails(title)

  return (
    <article
      className="flex min-w-0 flex-col overflow-hidden rounded-[4px] border bg-card"
      data-testid={testIds.search.result(title.id)}
      data-state={isApproved ? APPROVAL_STATES.approved : APPROVAL_STATES.unapproved}
    >
      <Poster title={title.title} type={title.type} poster={title.poster} className="aspect-[2/3] w-full text-xs" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 p-3">
        <h3 className="text-sm leading-snug font-semibold break-words">{title.title}</h3>
        {details ? <p className="text-xs leading-relaxed text-muted-foreground">{details}</p> : null}
        {isApproved ? <StateBadge>Already approved</StateBadge> : null}
        <div className="mt-auto grid w-full gap-1.5">
          {title.type === "movie" && !isApproved ? (
            <QuickApproval title={title} onApproved={onApproved} onDetails={onDetails} />
          ) : null}
          <Button variant="outline" size="sm" className="w-full" data-testid={testIds.search.details} onClick={onDetails}>
            View details<span className="sr-only"> for {title.title}</span>
          </Button>
        </div>
      </div>
    </article>
  )
}

/** Approves a movie at once when there is one Channel for it. Otherwise the Parent picks. */
function QuickApproval({ title, onApproved, onDetails }: Omit<SearchCardProps, "isApproved">) {
  const { secret } = useHousehold()
  const { data: channels = [] } = useChannels("movie")
  const [only, ...others] = channels

  const approval = useChange(
    (channelId: string) => approve({ data: { secret, type: title.type, imdbId: title.id, placements: [{ channelId }] } }),
    { onDone: onApproved },
  )

  return (
    <>
      {approval.isError ? (
        <p className="text-xs font-medium text-destructive" role="alert">
          {messageFor(approval.error, "This movie could not be approved. Try again.")}
        </p>
      ) : null}
      <Button
        size="sm"
        className="w-full"
        data-testid={testIds.search.approve}
        disabled={approval.isPending}
        onClick={() => (only && others.length === 0 ? approval.mutate(only.id) : onDetails())}
      >
        {approval.isPending ? "Approving…" : "Approve"}
        <span className="sr-only"> {title.title}</span>
      </Button>
    </>
  )
}
