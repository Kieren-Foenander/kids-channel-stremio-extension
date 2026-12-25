import { createFileRoute, Link } from "@tanstack/react-router"
import { useId, useState } from "react"
import { LibraryCard } from "~/components/library-card"
import { done, Loaded, NO_STATUS, Panel, StatusLine } from "~/components/notices"
import { PageHeader } from "~/components/page"
import { tabPanel, TypeTabs } from "~/components/type-tabs"
import { buttonClass } from "~/components/ui/button"
import { Input } from "~/components/ui/input"
import { NativeSelect } from "~/components/ui/native-select"
import { Skeleton } from "~/components/ui/skeleton"
import type { ProgrammeType } from "~/domain/content"
import { testIds } from "~/domain/test-ids"
import { counted } from "~/lib/format"
import { useHousehold } from "~/lib/household"
import { countsByType, LIBRARY_STATES, type LibraryState, matching } from "~/lib/library"
import { type Programme, useLibrary } from "~/lib/queries"

export const Route = createFileRoute("/households/$secret/approved-library")({ component: ApprovedLibraryPage })

const LIBRARY_TABS = "library"

const STATE_LABELS = {
  all: "All states",
  current: "Current",
  paused: "Paused",
  finished: "Finished",
} as const satisfies Record<LibraryState, string>

const statesFor = (type: ProgrammeType) =>
  type === "show" ? LIBRARY_STATES : LIBRARY_STATES.filter((state) => state === "all" || state === "current")

function ApprovedLibraryPage() {
  return (
    <div className="grid gap-6">
      <PageHeader ident="Household" title="Approved Library" description="Browse the shows and movies available to your Channels." />
      <Loaded
        query={useLibrary()}
        whilePending={<LibrarySkeleton />}
        title="Approved Library unavailable"
        fallback="The Approved Library could not be loaded. Try again."
      >
        {(programmes) => <Library programmes={programmes} />}
      </Loaded>
    </div>
  )
}

function Library({ programmes }: { readonly programmes: ReadonlyArray<Programme> }) {
  const [type, setType] = useState<ProgrammeType>("show")
  const [search, setSearch] = useState("")
  const [state, setState] = useState<LibraryState>("all")
  const [status, setStatus] = useState(NO_STATUS)
  const id = useId()
  const counts = countsByType(programmes)
  const visible = matching(programmes, { type, search, state })

  return (
    <>
      <TypeTabs
        id={LIBRARY_TABS}
        label="Programme type"
        selected={type}
        counts={counts}
        onSelect={(next) => {
          setType(next)
          setState("all")
        }}
      />

      <section
        className="grid items-end gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,0.35fr)]"
        aria-label={type === "show" ? "Show filters" : "Movie filters"}
      >
        <div>
          <label htmlFor={`${id}-search`} className="mb-1.5 block text-sm font-semibold">
            Search {type === "show" ? "shows" : "movies"}
          </label>
          <Input
            id={`${id}-search`}
            type="search"
            value={search}
            placeholder="Search by title"
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${id}-state`} className="mb-1.5 block text-sm font-semibold">
            State
          </label>
          <NativeSelect
            id={`${id}-state`}
            value={state}
            onChange={(event) => setState(LIBRARY_STATES.find((each) => each === event.target.value) ?? "all")}
          >
            {statesFor(type).map((each) => (
              <option key={each} value={each}>
                {STATE_LABELS[each]}
              </option>
            ))}
          </NativeSelect>
        </div>
      </section>

      <p className="text-sm text-muted-foreground" role="status">
        {counted(visible.length, "programme")} shown
      </p>
      <StatusLine {...status} />
      <div className="grid gap-4 lg:grid-cols-2" {...tabPanel(LIBRARY_TABS, type)}>
        {visible.map((programme) => (
          <LibraryCard key={programme.id} programme={programme} onChanged={(message) => setStatus(done(message))} />
        ))}
      </div>
      {visible.length === 0 ? <EmptyLibrary isFiltered={counts[type] > 0} /> : null}
    </>
  )
}

function EmptyLibrary({ isFiltered }: { readonly isFiltered: boolean }) {
  const { secret } = useHousehold()

  return (
    <Panel title={isFiltered ? "No programmes match these filters" : "No programmes approved yet"} data-testid={testIds.library.empty}>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        {isFiltered
          ? "Clear or change the filters to see more of your Approved Library."
          : "Search Cinemeta and approve a programme to begin building this Channel."}
      </p>
      <Link className={buttonClass({ className: "mt-4" })} to="/households/$secret/add-programmes" params={{ secret }}>
        Add Programmes
      </Link>
    </Panel>
  )
}

function LibrarySkeleton() {
  return (
    <div className="grid gap-6" aria-busy="true">
      <span className="sr-only">Loading Approved Library…</span>
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-16" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-44" />
        <Skeleton className="h-44" />
      </div>
    </div>
  )
}
