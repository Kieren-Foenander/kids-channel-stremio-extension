import { useState } from "react"
import { ASSIGNMENT_STATES, testIds } from "~/domain/test-ids"
import { setPaused } from "~/functions/api"
import { messageFor } from "~/lib/ask"
import { episodeCode, programmeDetails } from "~/lib/format"
import { useHousehold } from "~/lib/household"
import { isFinished } from "~/lib/library"
import { type Assignment, type Programme, useChange } from "~/lib/queries"
import { ManageChannelsDialog, ProgressDialog, RemoveDialog } from "./library-dialogs"
import { Poster } from "./poster"
import { StateBadge } from "./state-badge"
import { Button } from "./ui/button"

interface LibraryCardProps {
  readonly programme: Programme
  /** Told what a change did. */
  readonly onChanged: (message: string) => void
}

export function LibraryCard({ programme, onChanged }: LibraryCardProps) {
  const [open, setOpen] = useState<"channels" | "remove" | null>(null)
  const { type, title, assignments } = programme
  const details = programmeDetails(programme)

  const dialog = {
    programme,
    onDone: (message: string) => {
      setOpen(null)
      onChanged(message)
    },
    onClose: () => setOpen(null),
  }

  return (
    <article
      data-testid={testIds.library.programme(programme.imdbId)}
      className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-4 rounded-[4px] border bg-card p-4 max-[380px]:grid-cols-[4.5rem_minmax(0,1fr)]"
    >
      <Poster
        title={title}
        type={type}
        poster={programme.poster}
        className="h-36 w-24 rounded-[3px] text-[0.7rem] max-[380px]:h-27 max-[380px]:w-18"
      />
      <div className="min-w-0">
        <h2 className="text-base leading-snug font-semibold break-words">{title}</h2>
        {details ? <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{details}</p> : null}
        {type === "movie" ? (
          <>
            <div className="mt-2 flex min-h-6 flex-wrap gap-1.5">
              {assignments.some((assignment) => assignment.isCurrent) ? <StateBadge isCurrent>Current</StateBadge> : null}
            </div>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Channels: {assignments.map((assignment) => assignment.channelName).join(", ")}
            </p>
          </>
        ) : (
          <div className="mt-2 grid gap-2">
            {assignments.map((assignment) => (
              <ShowOnChannel key={assignment.channelId} programme={programme} assignment={assignment} onChanged={onChanged} />
            ))}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" data-testid={testIds.library.channels} onClick={() => setOpen("channels")}>
            Manage Channels
          </Button>
          <Button variant="outline" size="sm" data-testid={testIds.library.remove} onClick={() => setOpen("remove")}>
            Remove {type}
          </Button>
        </div>
      </div>
      {open === "channels" ? <ManageChannelsDialog {...dialog} /> : null}
      {open === "remove" ? <RemoveDialog {...dialog} /> : null}
    </article>
  )
}

const PAUSE_LABELS = { pause: "Pause show", pausing: "Pausing…", resume: "Resume show", resuming: "Resuming…" } as const

interface ShowOnChannelProps extends LibraryCardProps {
  readonly assignment: Assignment
}

function ShowOnChannel({ programme, assignment, onChanged }: ShowOnChannelProps) {
  const { secret } = useHousehold()
  const [isCorrecting, setIsCorrecting] = useState(false)
  const { channelId, channelName, isPaused, isCurrent, season, episode, episodeTitle } = assignment
  const hasFinished = isFinished(programme, assignment)
  const playing = hasFinished ? ASSIGNMENT_STATES.finished : ASSIGNMENT_STATES.playing

  const pause = useChange(() => setPaused({ data: { secret, channelId, programmeId: programme.id, isPaused: !isPaused } }), {
    onDone: () => onChanged(`${programme.title} ${isPaused ? "resumed" : "paused"} on ${channelName} with Show Progress unchanged.`),
  })

  const label = isPaused ? PAUSE_LABELS.resume : PAUSE_LABELS.pause
  const busyLabel = isPaused ? PAUSE_LABELS.resuming : PAUSE_LABELS.pausing

  return (
    <div
      className="rounded-[3px] border p-2 text-sm"
      data-testid={testIds.library.assignment(channelId)}
      data-state={isPaused ? ASSIGNMENT_STATES.paused : playing}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <strong className="mr-auto">{channelName}</strong>
        {isCurrent ? <StateBadge isCurrent>Current</StateBadge> : null}
        {isPaused ? <StateBadge>Paused</StateBadge> : null}
        {hasFinished ? <StateBadge>Finished</StateBadge> : null}
      </div>
      {season !== null && episode !== null ? (
        <p className="mt-1 text-muted-foreground">
          Show Progress: <span className="font-mono text-xs">{episodeCode({ season, episode })}</span> · {episodeTitle}
        </p>
      ) : null}
      {pause.isError ? (
        <p className="mt-1 font-medium text-destructive" role="alert">
          {messageFor(pause.error, "The show could not be updated. Try again.")}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" data-testid={testIds.library.pause} disabled={pause.isPending} onClick={() => pause.mutate()}>
          {pause.isPending ? busyLabel : label}
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-testid={testIds.library.progress}
          disabled={pause.isPending}
          onClick={() => setIsCorrecting(true)}
        >
          {hasFinished ? "Restart show" : "Correct Show Progress"}
        </Button>
      </div>
      {isCorrecting ? (
        <ProgressDialog
          programme={programme}
          assignment={assignment}
          onDone={(message) => {
            setIsCorrecting(false)
            onChanged(message)
          }}
          onClose={() => setIsCorrecting(false)}
        />
      ) : null}
    </div>
  )
}
