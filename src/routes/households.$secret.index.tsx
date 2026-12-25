import { createFileRoute, Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { Ident } from "~/components/ident"
import { Loaded } from "~/components/notices"
import { PageHeader } from "~/components/page"
import { Poster } from "~/components/poster"
import { buttonClass } from "~/components/ui/button"
import { Skeleton } from "~/components/ui/skeleton"
import type { ProgrammeType } from "~/domain/content"
import { testIds } from "~/domain/test-ids"
import type { getOverview } from "~/functions/api"
import type { Answer } from "~/lib/ask"
import { episodeLabel } from "~/lib/format"
import { useHousehold } from "~/lib/household"
import { useOverview } from "~/lib/queries"

export const Route = createFileRoute("/households/$secret/")({ component: OverviewPage })

type Overview = Answer<typeof getOverview>

function OverviewPage() {
  return (
    <section aria-labelledby="page-heading">
      <PageHeader
        ident="Household"
        title="Overview"
        description="Current Programmes, the immediate TV schedule, and useful next steps."
      />
      <Loaded
        query={useOverview()}
        whilePending={<OverviewSkeleton />}
        title="Household summary unavailable"
        fallback="The Household summary could not be loaded."
      >
        {(overview) => (
          <div className="grid gap-10">
            {overview.approved.shows + overview.approved.movies === 0 ? <EmptyHousehold /> : null}
            <OnNow {...overview} />
            <ComingUp channels={overview.tv} />
            <LibrarySummary {...overview.approved} />
            <NextActions />
          </div>
        )}
      </Loaded>
    </section>
  )
}

function EmptyHousehold() {
  const { secret } = useHousehold()

  return (
    <section className="flex flex-col gap-4 rounded-[4px] border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="text-lg font-semibold">Build your Approved Library</h2>
        <p className="mt-1 max-w-[40rem] text-sm leading-relaxed text-muted-foreground">
          Approve at least one show or movie before a Channel can choose its Current Programme.
        </p>
      </div>
      <Link className={buttonClass()} to="/households/$secret/add-programmes" params={{ secret }}>
        Add Programmes
      </Link>
    </section>
  )
}

const CHANNEL_LINK = "mt-2 inline-block text-sm font-medium text-accent underline-offset-4 hover:underline"

function OnNow({ approved, tv, movies }: Overview) {
  const { secret } = useHousehold()

  return (
    <section>
      <h2 className="mb-4 text-xl font-semibold tracking-[-0.01em]">On now</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {tv.map(({ id, name, schedule: [current] }) => (
          <ChannelCard
            key={id}
            type="show"
            name={name}
            programme={current ? { title: current.title, detail: episodeLabel(current), poster: current.poster } : null}
            empty={approved.shows === 0 ? "Approve a show to start the TV Channel." : "No eligible assigned show is available."}
          >
            <Link className={CHANNEL_LINK} to="/households/$secret/tv-channel" params={{ secret }} search={{ channel: id }}>
              View Channel
            </Link>
          </ChannelCard>
        ))}
        {movies.map(({ id, name, current }) => (
          <ChannelCard
            key={id}
            type="movie"
            name={name}
            programme={current ? { title: current.title, detail: current.releaseInfo, poster: current.poster } : null}
            empty={approved.movies === 0 ? "Approve a movie to start the Movie Channel." : "No assigned movie is currently available."}
          >
            <Link className={CHANNEL_LINK} to="/households/$secret/movie-channel" params={{ secret }} search={{ channel: id }}>
              View Channel
            </Link>
          </ChannelCard>
        ))}
      </div>
    </section>
  )
}

interface ChannelCardProps {
  readonly type: ProgrammeType
  readonly name: string
  readonly programme: { readonly title: string; readonly detail: string | null; readonly poster: string | null } | null
  readonly empty: string
  /** The link to the Channel. */
  readonly children: ReactNode
}

function ChannelCard({ type, name, programme, empty, children }: ChannelCardProps) {
  return (
    <article className="flex min-h-40 gap-4 rounded-[4px] border bg-card p-5">
      <div className="min-w-0 flex-1 self-center">
        <div className="mb-2 flex">
          <Ident>{type === "show" ? "TV" : "Movie"}</Ident>
        </div>
        <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{name}</h3>
        <h4 className="text-lg leading-snug font-semibold break-words">{programme?.title ?? "No Current Programme"}</h4>
        {programme ? (
          <p className="mt-1 font-mono text-xs text-muted-foreground">{programme.detail}</p>
        ) : (
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{empty}</p>
        )}
        {children}
      </div>
      {programme?.poster ? (
        <Poster
          title={programme.title}
          type={type}
          poster={programme.poster}
          className="h-27 w-18 self-center rounded-[3px] text-[0.7rem]"
        />
      ) : null}
    </article>
  )
}

function ComingUp({ channels }: { readonly channels: Overview["tv"] }) {
  const { secret } = useHousehold()

  return (
    <section>
      <div className="mb-4 flex items-end justify-between gap-4">
        <h2 className="text-xl font-semibold tracking-[-0.01em]">Coming up on TV Channels</h2>
        <Link
          className="shrink-0 text-sm font-medium text-accent underline-offset-4 hover:underline"
          to="/households/$secret/tv-channel"
          params={{ secret }}
        >
          View TV Channels
        </Link>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        {channels.map(({ id, name, schedule: [, ...upcoming] }) => (
          <article key={id}>
            <h3 className="mb-2 text-sm font-semibold">{name}</h3>
            {upcoming.length === 0 ? (
              <p className="text-sm leading-relaxed text-muted-foreground">No upcoming programmes are scheduled.</p>
            ) : (
              <ol className="divide-y border-y">
                {upcoming.map((programme, index) => (
                  <li key={programme.position} className="flex items-center gap-3 px-4 py-3">
                    <span className="w-6 shrink-0 font-mono text-xs font-semibold text-muted-foreground" aria-hidden="true">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="min-w-0">
                      <strong className="block truncate text-sm font-medium">{programme.title}</strong>
                      <small className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">{episodeLabel(programme)}</small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </article>
        ))}
      </div>
    </section>
  )
}

function LibrarySummary({ shows, movies }: Overview["approved"]) {
  return (
    <section className="flex flex-col gap-4 border-y py-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="text-lg font-semibold">Approved Library</h2>
        <p className="mt-1 text-sm text-muted-foreground">Programmes your Channels may choose from.</p>
      </div>
      <dl className="flex gap-8">
        <div className="flex flex-col-reverse">
          <dt className="text-xs font-semibold text-muted-foreground">Shows</dt>
          <dd className="font-mono text-2xl font-bold" data-testid={testIds.overview.approvedShows} data-value={shows}>
            {shows}
          </dd>
        </div>
        <div className="flex flex-col-reverse">
          <dt className="text-xs font-semibold text-muted-foreground">Movies</dt>
          <dd className="font-mono text-2xl font-bold" data-testid={testIds.overview.approvedMovies} data-value={movies}>
            {movies}
          </dd>
        </div>
      </dl>
    </section>
  )
}

function NextActions() {
  const { secret } = useHousehold()

  return (
    <nav aria-label="Overview quick actions">
      <h2 className="mb-3 text-lg font-semibold">Next actions</h2>
      <div className="flex flex-wrap gap-2">
        <Link className={buttonClass()} to="/households/$secret/add-programmes" params={{ secret }}>
          Add Programmes
        </Link>
        <Link className={buttonClass({ variant: "outline" })} to="/households/$secret/approved-library" params={{ secret }}>
          Approved Library
        </Link>
        <Link className={buttonClass({ variant: "outline" })} to="/households/$secret/settings" hash="installation" params={{ secret }}>
          Install in Stremio
        </Link>
      </div>
    </nav>
  )
}

function OverviewSkeleton() {
  return (
    <div className="grid gap-10" aria-busy="true">
      <span className="sr-only">Loading Household overview…</span>
      <div>
        <Skeleton className="mb-4 h-7 w-40" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      </div>
      <div>
        <Skeleton className="mb-4 h-7 w-64" />
        <Skeleton className="h-36" />
      </div>
      <Skeleton className="h-24" />
    </div>
  )
}
