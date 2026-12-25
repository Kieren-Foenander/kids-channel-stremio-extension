import { useState } from "react"
import { channelTypeFor, type Title } from "~/domain/content"
import { testIds } from "~/domain/test-ids"
import { approve, createChannel } from "~/functions/api"
import { messageFor } from "~/lib/ask"
import { CHANNEL_NAME_LENGTH, isChannelName } from "~/lib/checks"
import { titleDetails } from "~/lib/format"
import { useHousehold } from "~/lib/household"
import { placementsWithStarts, type Starts } from "~/lib/placements"
import { useChange, useChannels, useTitle } from "~/lib/queries"
import { ChannelChecklist, LoadedEpisodes, StartingEpisodes } from "./channel-choices"
import { ErrorNote } from "./notices"
import { Button } from "./ui/button"
import { Dialog, DialogActions } from "./ui/dialog"
import { Input } from "./ui/input"

/** A search result in full, and approving it for the Channels the Parent picks. */

interface ApproveDialogProps {
  readonly title: Title
  readonly isApproved: boolean
  readonly onApproved: () => void
  readonly onClose: () => void
}

export function ApproveDialog({ title, isApproved, onApproved, onClose }: ApproveDialogProps) {
  const { secret } = useHousehold()
  const channels = useChannels(channelTypeFor(title.type))
  const [picked, setPicked] = useState<ReadonlyArray<string> | null>(null)
  const [starts, setStarts] = useState<Starts>(new Map())
  const show = useTitle(title.type, title.id, { isEnabled: title.type === "show" && !isApproved })
  const [only, ...others] = channels.data ?? []
  // With one Channel there is nothing to pick.
  const selected = picked ?? (only && others.length === 0 ? [only.id] : [])
  const episodes = show.data?.episodes ?? []

  const placements =
    title.type === "movie" ? selected.map((channelId) => ({ channelId })) : placementsWithStarts(selected, starts, episodes)

  const approval = useChange(
    (chosen: NonNullable<typeof placements>) =>
      approve({ data: { secret, type: title.type, imdbId: title.id, placements: chosen } }),
    { onDone: onApproved },
  )

  const details = titleDetails(title)

  return (
    <Dialog
      ident={title.type === "show" ? "Show" : "Movie"}
      title={title.title}
      description={
        <>
          {details ? <p className="text-xs leading-relaxed">{details}</p> : null}
          <p className="mt-2 max-h-[min(40vh,18rem)] overflow-y-auto leading-relaxed text-foreground">
            {show.data?.description ?? title.description ?? "No description is available."}
          </p>
        </>
      }
      isWide
      isBusy={approval.isPending}
      onClose={onClose}
    >
      {isApproved ? (
        <p className="text-sm font-medium text-accent" role="status">
          This {title.type} is already in the Approved Library.
        </p>
      ) : (
        <>
          <ChannelChecklist
            legend="Assign to Channels"
            channels={channels.data ?? []}
            selected={selected}
            isDisabled={approval.isPending}
            onChange={setPicked}
          >
            <ChannelsState title={title} query={channels} hasPicked={selected.length > 0} />
          </ChannelChecklist>
          {title.type === "show" ? (
            <LoadedEpisodes query={show}>
              {(loaded) => (
                <StartingEpisodes
                  title={title.title}
                  channels={(channels.data ?? []).filter((channel) => selected.includes(channel.id))}
                  episodes={loaded.episodes}
                  starts={starts}
                  isDisabled={approval.isPending}
                  onChange={setStarts}
                />
              )}
            </LoadedEpisodes>
          ) : null}
        </>
      )}
      <ErrorNote data-testid={testIds.dialog.error}>
        {messageFor(approval.error, "The programme could not be approved. Try again.")}
      </ErrorNote>
      <DialogActions cancelLabel="Close" isBusy={approval.isPending} onCancel={onClose}>
        <Button
          data-testid={testIds.dialog.confirm}
          disabled={approval.isPending || isApproved || !placements || placements.length === 0}
          onClick={() => placements && approval.mutate(placements)}
        >
          <ApproveLabel type={title.type} isApproved={isApproved} isPending={approval.isPending} />
        </Button>
      </DialogActions>
    </Dialog>
  )
}

interface ApproveLabelProps {
  readonly type: Title["type"]
  readonly isApproved: boolean
  readonly isPending: boolean
}

function ApproveLabel({ type, isApproved, isPending }: ApproveLabelProps) {
  if (isPending) return "Approving…"

  return isApproved ? "Already approved" : `Approve ${type}`
}

interface ChannelsStateProps {
  readonly title: Title
  readonly query: ReturnType<typeof useChannels>
  readonly hasPicked: boolean
}

/** What to say about the Channels to pick from. Only a list that did load can be empty. */
function ChannelsState({ title, query, hasPicked }: ChannelsStateProps) {
  if (query.data === undefined) {
    if (!query.isError) {
      return (
        <p className="text-sm text-muted-foreground" role="status">
          Loading Channels…
        </p>
      )
    }

    return (
      <div role="alert">
        <p className="text-sm text-destructive">{messageFor(query.error, "Channels could not be loaded.")}</p>
        <Button variant="outline" size="sm" className="mt-3" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  if (query.data.length === 0) return <FirstChannel type={title.type} />

  return hasPicked ? null : <p className="text-xs text-muted-foreground">Choose at least one Channel.</p>
}

function FirstChannel({ type }: { readonly type: Title["type"] }) {
  const { secret } = useHousehold()
  const [name, setName] = useState("")
  const create = useChange(() => createChannel({ data: { secret, type: channelTypeFor(type), name } }))

  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">Create a compatible Channel before approving this programme.</p>
      <div className="flex gap-2">
        <Input
          aria-label="New Channel name"
          maxLength={CHANNEL_NAME_LENGTH}
          value={name}
          disabled={create.isPending}
          placeholder="Channel name"
          onChange={(event) => setName(event.target.value)}
        />
        <Button variant="outline" disabled={create.isPending || !isChannelName(name)} onClick={() => create.mutate()}>
          {create.isPending ? "Creating…" : "Create"}
        </Button>
      </div>
      {create.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {messageFor(create.error, "The Channel could not be created.")}
        </p>
      ) : null}
    </div>
  )
}
