import { episodeLabel } from "~/lib/format"
import { preparationCounts, preparationItemLabel, preparationLabel } from "~/lib/preparation"
import { type Preparation, usePreparation } from "~/lib/queries"
import { Ident } from "./ident"
import { StateBadge } from "./state-badge"

/** How far the next programmes of a TV Channel are with getting a stream ready. */

function Count({ count, children }: { readonly count: number; readonly children: string }) {
  return count > 0 ? (
    <span className="font-mono text-xs text-muted-foreground">
      {count} {children}
    </span>
  ) : null
}

function Progress({ run }: { readonly run: Preparation }) {
  const counts = preparationCounts(run.items)

  return (
    <div className="mt-5 border-t pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <StateBadge isCurrent={run.isActive}>{preparationLabel(run)}</StateBadge>
        <span className="font-mono text-xs text-muted-foreground">
          {counts.ready}/{run.items.length} ready
        </span>
        <Count count={counts.downloading}>downloading</Count>
        <Count count={counts.trying}>trying</Count>
        <Count count={counts.unavailable}>unavailable</Count>
      </div>
      <ol className="mt-4 grid gap-2" aria-label="Preparation progress">
        {run.items.map((item) => (
          <li key={item.videoId} className="flex min-w-0 items-center gap-3 border-t px-1 pt-2 text-sm">
            <div className="min-w-0 flex-1">
              <strong className="block truncate font-medium">{item.showTitle}</strong>
              <span className="block truncate font-mono text-xs text-muted-foreground">{episodeLabel(item)}</span>
              {item.message ? <span className="mt-0.5 block text-xs text-muted-foreground">{item.message}</span> : null}
            </div>
            <StateBadge isCurrent={item.status === "ready"}>{preparationItemLabel(item)}</StateBadge>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function PreparationPanel({ channelId }: { readonly channelId: string }) {
  const { data: run, isError, isSuccess } = usePreparation(channelId)
  const hasItems = run ? run.items.length > 0 : false

  return (
    <section className="rounded-[4px] border bg-card p-5">
      <div className="max-w-2xl">
        <div className="mb-2 flex">
          <Ident>TorBox</Ident>
        </div>
        <h2 className="text-xl font-semibold tracking-[-0.01em]">Automatic Channel warm-up</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Kids Channels automatically keeps the next five scheduled episodes for this Channel ready in TorBox. Preparation is shared fairly
          across all TV Channels.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Cached matches become ready immediately. When none are cached, TorBox downloads one exact-match source and Kids Channels keeps
          checking it.
        </p>
      </div>
      {run && hasItems ? <Progress run={run} /> : null}
      {isSuccess && !hasItems ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Warm-up begins automatically when TorBox is connected and the TV Channel has scheduled episodes.
        </p>
      ) : null}
      {isError ? (
        <p className="mt-4 text-sm text-destructive" role="alert">
          Preparation status could not be loaded.
        </p>
      ) : null}
    </section>
  )
}
