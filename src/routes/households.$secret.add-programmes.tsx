import { createFileRoute } from "@tanstack/react-router"
import { Predicate } from "effect"
import { type FormEvent, useId, useState } from "react"
import { ApproveDialog } from "~/components/approve-dialog"
import { ErrorNote, Loaded, NO_STATUS, done, Panel, StatusLine } from "~/components/notices"
import { PageHeader } from "~/components/page"
import { SearchCard } from "~/components/search-card"
import { tabPanel, TypeTabs } from "~/components/type-tabs"
import { Button } from "~/components/ui/button"
import { Input } from "~/components/ui/input"
import type { ProgrammeType, Title } from "~/domain/content"
import { FIELD_STATES, testIds } from "~/domain/test-ids"
import { isQuery, QUERY_LENGTHS } from "~/lib/checks"
import { countsByType } from "~/lib/library"
import { useLibrary, useSearch } from "~/lib/queries"

interface Search {
  readonly q?: string | undefined
  readonly type?: ProgrammeType | undefined
  readonly page?: number | undefined
}

export const Route = createFileRoute("/households/$secret/add-programmes")({
  // The router reads "?q=24" as a number.
  validateSearch: ({ q, type, page }): Search => ({
    q: Predicate.isString(q) || Predicate.isNumber(q) ? String(q) : undefined,
    type: type === "movie" || type === "show" ? type : undefined,
    page: Predicate.isNumber(page) && Number.isInteger(page) && page > 0 ? page : undefined,
  }),
  component: AddProgrammesPage,
})

const PAGE_SIZE = 12

const LENGTH_PROBLEM = `Search must contain between ${QUERY_LENGTHS.least} and ${QUERY_LENGTHS.most} characters.`

function AddProgrammesPage() {
  const { q = "", type = "show", page = 1 } = Route.useSearch()
  const navigate = Route.useNavigate()
  const query = q.trim()

  return (
    <div className="grid gap-8">
      <PageHeader
        ident="Approved Library"
        title="Add Programmes"
        description="Search Cinemeta, review a programme, then approve it for your Channels."
      />
      <SearchForm query={query} onSearch={(next) => void navigate({ search: { q: next, type, page: 1 } })} />
      {query !== "" && !isQuery(query) ? <ErrorNote>{LENGTH_PROBLEM}</ErrorNote> : null}
      {isQuery(query) ? (
        <Results
          key={query}
          query={query}
          type={type}
          page={page}
          onMove={(search) => void navigate({ search: { q: query, type, page: 1, ...search } })}
        />
      ) : null}
    </div>
  )
}

interface SearchFormProps {
  /** What the page shows now. It changes without the form when the Parent goes back. */
  readonly query: string
  readonly onSearch: (query: string) => void
}

function SearchForm({ query, onSearch }: SearchFormProps) {
  const [shownQuery, setShownQuery] = useState(query)
  const [input, setInput] = useState(query)
  const [isRefused, setIsRefused] = useState(false)
  const id = useId()

  if (shownQuery !== query) {
    setShownQuery(query)
    setInput(query)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setIsRefused(!isQuery(input))

    if (isQuery(input)) onSearch(input.trim())
  }

  return (
    <section>
      <h2 className="text-xl font-semibold tracking-[-0.01em]">Search Cinemeta</h2>
      <form className="mt-4 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]" onSubmit={submit} noValidate>
        <div>
          <label htmlFor={id} className="text-sm font-semibold">
            Search Cinemeta for shows and movies
          </label>
          <Input
            id={id}
            type="search"
            maxLength={QUERY_LENGTHS.most}
            value={input}
            placeholder="Bluey, Paddington…"
            className="mt-2 h-11"
            aria-invalid={isRefused}
            aria-describedby={`${id}-error`}
            data-testid={testIds.search.query}
            data-state={isRefused ? FIELD_STATES.refused : FIELD_STATES.fine}
            onChange={(event) => {
              setInput(event.target.value)
              setIsRefused(false)
            }}
          />
          {isRefused ? (
            <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-destructive" role="alert">
              {LENGTH_PROBLEM}
            </p>
          ) : null}
        </div>
        <Button type="submit" className="h-11 max-sm:w-full" data-testid={testIds.search.submit}>
          Search
        </Button>
      </form>
    </section>
  )
}

interface ResultsProps {
  readonly query: string
  readonly type: ProgrammeType
  readonly page: number
  readonly onMove: (search: Pick<Search, "type" | "page">) => void
}

function Results({ query, ...props }: ResultsProps) {
  return (
    <Loaded
      query={useSearch(query)}
      whilePending={
        <p className="text-sm text-muted-foreground" role="status">
          Searching Cinemeta…
        </p>
      }
      title="Search unavailable"
      fallback="Cinemeta search is temporarily unavailable. Try again."
    >
      {(titles) => <FoundTitles query={query} titles={titles} {...props} />}
    </Loaded>
  )
}

const RESULT_TABS = "search-results"

function FoundTitles({ query, titles, type, page, onMove }: ResultsProps & { readonly titles: ReadonlyArray<Title> }) {
  const library = useLibrary()
  const [detail, setDetail] = useState<Title | null>(null)
  const [status, setStatus] = useState(NO_STATUS)
  const found = titles.filter((title) => title.type === type)
  const pageCount = Math.max(1, Math.ceil(found.length / PAGE_SIZE))
  const visible = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const noun = type === "show" ? "shows" : "movies"

  const isApproved = (title: Title) =>
    library.data?.some((programme) => programme.type === title.type && programme.imdbId === title.id) ?? false

  const announce = (title: Title) => setStatus(done(`“${title.title}” added to the Approved Library.`))

  return (
    <section className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-xl font-semibold tracking-[-0.01em]">Results for “{query}”</h2>
        <p className="font-mono text-xs font-medium text-muted-foreground">{titles.length} total</p>
      </div>
      <TypeTabs
        id={RESULT_TABS}
        label="Search result type"
        selected={type}
        counts={countsByType(titles)}
        onSelect={(next) => onMove({ type: next })}
      />
      <StatusLine {...status} />
      <div className="grid gap-5" {...tabPanel(RESULT_TABS, type)}>
        {found.length === 0 ? (
          <Panel title={`No matching ${noun}`}>
            <p className="mt-1 text-sm text-muted-foreground">Try the other result tab or search for another title.</p>
          </Panel>
        ) : null}
        {page > pageCount ? (
          <Panel title="That result page is unavailable">
            <Button variant="outline" className="mt-4" onClick={() => onMove({ page: pageCount })}>
              Go to page {pageCount}
            </Button>
          </Panel>
        ) : null}
        {visible.length > 0 ? (
          <>
            <p className="text-sm text-muted-foreground" role="status">
              Showing {visible.length} of {found.length} {noun}, page {page} of {pageCount}
            </p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {visible.map((title) => (
                <SearchCard
                  key={title.id}
                  title={title}
                  isApproved={isApproved(title)}
                  onApproved={() => announce(title)}
                  onDetails={() => setDetail(title)}
                />
              ))}
            </div>
          </>
        ) : null}
        {pageCount > 1 && page <= pageCount ? (
          <nav className="flex items-center justify-center gap-4 max-sm:justify-between" aria-label="Search result pages">
            <Button variant="outline" disabled={page <= 1} onClick={() => onMove({ page: page - 1 })}>
              Previous
            </Button>
            <span className="font-mono text-xs font-medium">
              Page {page} of {pageCount}
            </span>
            <Button variant="outline" disabled={page >= pageCount} onClick={() => onMove({ page: page + 1 })}>
              Next
            </Button>
          </nav>
        ) : null}
      </div>
      {detail ? (
        <ApproveDialog
          title={detail}
          isApproved={isApproved(detail)}
          onApproved={() => {
            announce(detail)
            setDetail(null)
          }}
          onClose={() => setDetail(null)}
        />
      ) : null}
    </section>
  )
}
