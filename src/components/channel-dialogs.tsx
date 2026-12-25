import { type FormEvent, useState } from "react"
import type { ChannelType } from "~/domain/content"
import { testIds } from "~/domain/test-ids"
import { createChannel, deleteChannel, renameChannel } from "~/functions/api"
import { messageFor } from "~/lib/ask"
import { CHANNEL_NAME_LENGTH, isChannelName } from "~/lib/checks"
import { counted } from "~/lib/format"
import { useHousehold } from "~/lib/household"
import { type Channel, useChange, useChannelProgrammes } from "~/lib/queries"
import { ErrorNote } from "./notices"
import { Button } from "./ui/button"
import { ConfirmDialog, Dialog, DialogActions } from "./ui/dialog"
import { Input } from "./ui/input"

/** Making, naming and deleting Channels. Each calls `onDone` with what to tell the Parent, and closes. */

interface NameDialogProps {
  readonly title: string
  readonly initialName: string
  readonly change: { readonly isPending: boolean; readonly error: Error | null; readonly mutate: (name: string) => void }
  readonly onClose: () => void
}

function NameDialog({ title, initialName, change, onClose }: NameDialogProps) {
  const [name, setName] = useState(initialName)

  const submit = (event: FormEvent) => {
    event.preventDefault()

    if (isChannelName(name)) change.mutate(name)
  }

  return (
    <Dialog
      title={title}
      description="Names can repeat. This name identifies the Channel in the Parent Page and Stremio."
      isBusy={change.isPending}
      onClose={onClose}
    >
      <form className="grid gap-4" onSubmit={submit}>
        <label className="block text-sm font-semibold">
          Channel name
          <Input
            className="mt-2 font-normal"
            maxLength={CHANNEL_NAME_LENGTH}
            required
            value={name}
            data-testid={testIds.channels.name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <ErrorNote data-testid={testIds.dialog.error}>{messageFor(change.error, "The Channel could not be saved.")}</ErrorNote>
        <DialogActions isBusy={change.isPending} onCancel={onClose}>
          <Button type="submit" data-testid={testIds.dialog.confirm} disabled={change.isPending || !isChannelName(name)}>
            {change.isPending ? "Saving…" : "Save Channel"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}

interface CreateChannelDialogProps {
  readonly type: ChannelType
  readonly onCreated: (channel: Channel) => void
  readonly onClose: () => void
}

export function CreateChannelDialog({ type, onCreated, onClose }: CreateChannelDialogProps) {
  const { secret } = useHousehold()

  const create = useChange((name: string) => createChannel({ data: { secret, type, name } }), {
    channelsAfter: (channels, created) => [...channels, created],
    onDone: onCreated,
  })

  return <NameDialog title={type === "tv" ? "Create TV Channel" : "Create Movie Channel"} initialName="" change={create} onClose={onClose} />
}

interface ChannelDialogProps {
  readonly channel: Channel
  readonly onDone: (message: string) => void
  readonly onClose: () => void
}

export function RenameChannelDialog({ channel, onDone, onClose }: ChannelDialogProps) {
  const { secret } = useHousehold()

  const rename = useChange((name: string) => renameChannel({ data: { secret, channelId: channel.id, name } }), {
    channelsAfter: (channels, _, name) => channels.map((each) => (each.id === channel.id ? { ...each, name: name.trim() } : each)),
    onDone: (_, name) => onDone(`${name.trim()} saved.`),
  })

  return <NameDialog title={`Rename ${channel.name}`} initialName={channel.name} change={rename} onClose={onClose} />
}

export function DeleteChannelDialog({ channel, onDone, onClose }: ChannelDialogProps) {
  const { secret } = useHousehold()
  const affected = useChannelProgrammes(channel.id)
  const programmes = affected.data ?? []
  const leaving = programmes.filter((programme) => programme.isOnlyHere).length

  const remove = useChange(() => deleteChannel({ data: { secret, channelId: channel.id } }), {
    channelsAfter: (channels) => channels.filter((each) => each.id !== channel.id),
    deletedChannelId: channel.id,
    onDone: () => onDone(`Channel deleted${leaving > 0 ? `; ${counted(leaving, "unassigned programme")} removed` : ""}.`),
  })

  return (
    <ConfirmDialog
      title={`Delete ${channel.name}?`}
      description="Its schedule, progress, and history will be removed. Programmes assigned nowhere else will also leave the Approved Library."
      confirmLabel="Delete Channel"
      busyLabel="Deleting…"
      fallback="The Channel could not be deleted."
      change={remove}
      isReady={affected.isSuccess}
      onClose={onClose}
    >
      {affected.isPending ? (
        <p className="text-muted-foreground" role="status">
          Loading affected programmes…
        </p>
      ) : null}
      {affected.isError ? (
        <ErrorNote>The deletion impact could not be loaded. Try again before deleting this Channel.</ErrorNote>
      ) : null}
      {affected.isSuccess && programmes.length === 0 ? (
        <p className="text-muted-foreground">This Channel has no Channel Assignments.</p>
      ) : null}
      {programmes.length > 0 ? (
        <div className="grid gap-2">
          <p>Deleting this Channel removes these Channel Assignments:</p>
          <ul className="grid gap-1" aria-label="Affected Channel Assignments">
            {programmes.map((programme) => (
              <li key={programme.id}>
                <strong>{programme.title}</strong> —{" "}
                {programme.isOnlyHere ? "leaves the Approved Library" : "remains assigned to another Channel"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </ConfirmDialog>
  )
}
