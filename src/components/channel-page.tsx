import type { UseQueryResult } from "@tanstack/react-query"
import { type ReactNode, useId, useState } from "react"
import { CHANNELS_PER_TYPE, type ChannelType, type ProgrammeType } from "~/domain/content"
import { testIds } from "~/domain/test-ids"
import { type Channel, useChannels } from "~/lib/queries"
import { CreateChannelDialog, DeleteChannelDialog, RenameChannelDialog } from "./channel-dialogs"
import { Ident } from "./ident"
import { Loaded, Panel } from "./notices"
import { PageHeader } from "./page"
import { Poster } from "./poster"
import { PreviewList } from "./preview-list"
import { Button } from "./ui/button"
import { NativeSelect } from "./ui/native-select"
import { Skeleton } from "./ui/skeleton"

/** What the pages of TV and Movie Channels share. */

const RECENT_SHOWN = 5

interface PickerProps {
  readonly type: ChannelType
  readonly channels: ReadonlyArray<Channel>
  readonly selected: Channel | undefined
  readonly onSelect: (channelId: string) => void
}

function ChannelPicker({ type, channels, selected, onSelect }: PickerProps) {
  const [open, setOpen] = useState<"create" | "rename" | "delete" | null>(null)
  const [message, setMessage] = useState("")
  const id = useId()
  const kind = type === "tv" ? "TV" : "Movie"
  const close = () => setOpen(null)

  const finish = (outcome: string) => {
    setMessage(outcome)
    close()
  }

  return (
    <section className="grid gap-3 rounded-[4px] border bg-card p-4" aria-label={`${kind} Channel collection`}>
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
            {kind} Channel
          </label>
          <NativeSelect
            id={id}
            value={selected?.id ?? ""}
            disabled={!selected}
            data-testid={testIds.channels.choice}
            onChange={(event) => onSelect(event.target.value)}
          >
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            data-testid={testIds.channels.create}
            disabled={channels.length >= CHANNELS_PER_TYPE}
            onClick={() => setOpen("create")}
          >
            Create Channel
          </Button>
          <Button variant="outline" data-testid={testIds.channels.rename} disabled={!selected} onClick={() => setOpen("rename")}>
            Rename
          </Button>
          <Button variant="outline" data-testid={testIds.channels.delete} disabled={!selected} onClick={() => setOpen("delete")}>
            Delete
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground" data-testid={testIds.channels.count} data-value={channels.length}>
        {channels.length}/{CHANNELS_PER_TYPE} {kind} Channels configured. Channels stay in creation order.
      </p>
      <p className="text-sm font-medium text-accent empty:hidden" role="status">
        {message}
      </p>

      {open === "create" ? (
        <CreateChannelDialog
          type={type}
          onCreated={(channel) => {
            onSelect(channel.id)
            finish(`${channel.name} created.`)
          }}
          onClose={close}
        />
      ) : null}
      {open === "rename" && selected ? <RenameChannelDialog channel={selected} onDone={finish} onClose={close} /> : null}
      {open === "delete" && selected ? (
        <DeleteChannelDialog
          channel={selected}
          onDone={(outcome) => {
            const next = channels.find((channel) => channel.id !== selected.id)

            if (next) onSelect(next.id)

            finish(outcome)
          }}
          onClose={close}
        />
      ) : null}
    </section>
  )
}

const TEXTS = {
  tv: {
    title: "TV Channels",
    description: "Create named TV Channels, then inspect the schedule and playback state for each one.",
    empty: "No TV Channels",
    start: "Create a TV Channel above to start scheduling approved shows.",
  },
  movie: {
    title: "Movie Channels",
    description: "Create named Movie Channels, then inspect the current movie and remaining rotation for each one.",
    empty: "No Movie Channels",
    start: "Create a Movie Channel above to start rotating approved movies.",
  },
} as const

interface ChannelPageProps {
  readonly type: ChannelType
  readonly selectedId: string | undefined
  readonly onSelect: (channelId: string) => void
  /** Draws the Channel. Its key is the Channel's id, so nothing said about one shows beside another. */
  readonly children: (channel: Channel) => ReactNode
}

export function ChannelPage({ type, selectedId, onSelect, children }: ChannelPageProps) {
  const texts = TEXTS[type]

  return (
    <section className="grid gap-10" aria-labelledby="page-heading">
      <PageHeader ident="Channels" title={texts.title} description={texts.description} />
      <Loaded
        query={useChannels(type)}
        whilePending={<ChannelSkeleton />}
        title="Channels unavailable"
        fallback="Channels could not be loaded. Check your connection and try again."
      >
        {(channels) => {
          // A link can name a Channel that has been deleted since.
          const selected = channels.find((channel) => channel.id === selectedId) ?? channels[0]

          return (
            <>
              <ChannelPicker type={type} channels={channels} selected={selected} onSelect={onSelect} />
              {selected ? (
                children(selected)
              ) : (
                <Panel title={texts.empty} data-testid={testIds.channels.empty}>
                  <p className="mt-1 text-sm text-muted-foreground">{texts.start}</p>
                </Panel>
              )}
            </>
          )
        }}
      </Loaded>
    </section>
  )
}

function ChannelSkeleton() {
  return (
    <div className="grid gap-6" role="status" aria-busy="true">
      <Skeleton className="h-48" />
      <Skeleton className="h-96" />
      <span className="sr-only">Loading Channel…</span>
    </div>
  )
}

interface LoadedChannelProps<A> {
  readonly query: UseQueryResult<A, Error>
  readonly children: (state: A) => ReactNode
}

export function LoadedChannel<A>({ query, children }: LoadedChannelProps<A>) {
  return (
    <Loaded
      query={query}
      whilePending={<ChannelSkeleton />}
      title="Channel unavailable"
      fallback="Channel data could not be loaded. Check your connection and try again."
    >
      {children}
    </Loaded>
  )
}

interface OnNowProps {
  readonly type: ProgrammeType
  readonly programme: { readonly title: string; readonly detail: string; readonly poster: string | null } | null
  readonly emptyTitle: string
  readonly emptyDetail: string
  readonly "data-testid": string
  readonly "data-value": string
}

export function OnNow({ type, programme, emptyTitle, emptyDetail, ...props }: OnNowProps) {
  return (
    <section
      className="relative flex min-h-48 items-center gap-6 rounded-[4px] border bg-card p-6 before:absolute before:inset-y-4 before:left-0 before:w-0.5 before:rounded-full before:bg-signal"
      aria-label="Current Programme"
      {...props}
    >
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex">
          <Ident>On now</Ident>
        </div>
        <h2 className="text-[clamp(1.4rem,4vw,2rem)] leading-tight font-semibold tracking-[-0.02em] break-words">
          {programme?.title ?? emptyTitle}
        </h2>
        <p className={`mt-2 text-sm text-muted-foreground ${programme ? "font-mono" : ""}`}>{programme?.detail ?? emptyDetail}</p>
      </div>
      {programme?.poster ? (
        <Poster
          title={programme.title}
          type={type}
          poster={programme.poster}
          className="h-36 w-24 rounded-[3px] text-[0.7rem] max-sm:h-27 max-sm:w-18"
        />
      ) : null}
    </section>
  )
}

interface ListHeadingProps {
  readonly children: string
  readonly aside?: ReactNode
}

export function ListHeading({ children, aside }: ListHeadingProps) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
      <h2 className="text-xl font-semibold tracking-[-0.01em]">{children}</h2>
      {aside}
    </div>
  )
}

export function ListCount({ children }: { readonly children: string }) {
  return <span className="font-mono text-xs font-medium text-muted-foreground">{children}</span>
}

interface ListedProgrammeProps {
  readonly title: string
  readonly detail?: string | null
  /** Its place in the list, for a list of what is to come. */
  readonly place?: number
  readonly isCurrent?: boolean
  readonly children?: ReactNode
  readonly "data-testid"?: string
}

export function ListedProgramme({ title, detail, place, isCurrent = false, children, "data-testid": testId }: ListedProgrammeProps) {
  return (
    <li
      aria-current={isCurrent}
      data-testid={testId}
      className="relative flex min-w-0 items-center gap-3 px-2 py-3 aria-[current=true]:before:absolute aria-[current=true]:before:inset-y-2 aria-[current=true]:before:left-0 aria-[current=true]:before:w-0.5 aria-[current=true]:before:rounded-full aria-[current=true]:before:bg-signal"
    >
      {place === undefined ? null : (
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-[3px] border font-mono text-xs font-semibold text-muted-foreground"
          aria-hidden="true"
        >
          {place}
        </span>
      )}
      <div className="grid min-w-0 gap-0.5">
        <strong className="truncate text-sm font-medium">{title}</strong>
        {detail ? <span className="truncate font-mono text-xs text-muted-foreground">{detail}</span> : null}
      </div>
      {children}
    </li>
  )
}

interface Played {
  readonly title: string
  readonly detail?: string
  readonly playedAt: string
}

interface RecentPlaybackProps {
  readonly items: ReadonlyArray<Played>
  readonly action?: ReactNode
}

export function RecentPlayback({ items, action }: RecentPlaybackProps) {
  return (
    <section>
      <ListHeading aside={action}>Recent playback</ListHeading>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No recent playback.</p>
      ) : (
        <PreviewList items={items} label="Recent playback" shown={RECENT_SHOWN}>
          {(item) => (
            <ListedProgramme key={item.playedAt} title={item.title} detail={item.detail}>
              <time dateTime={item.playedAt} className="ml-auto shrink-0 font-mono text-xs text-muted-foreground max-sm:hidden">
                {new Date(item.playedAt).toLocaleDateString()}
              </time>
            </ListedProgramme>
          )}
        </PreviewList>
      )}
    </section>
  )
}

interface ChannelActionProps {
  readonly title: string
  readonly description: string
  readonly children: ReactNode
}

export function ChannelAction({ title, description, children }: ChannelActionProps) {
  return (
    <section className="flex flex-col gap-4 border-t pt-6 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  )
}
