import { useState } from "react"
import { channelTypeFor } from "~/domain/content"
import { testIds } from "~/domain/test-ids"
import { removeProgramme, setPlacements, setShowProgress } from "~/functions/api"
import { messageFor } from "~/lib/ask"
import { useHousehold } from "~/lib/household"
import { isFinished } from "~/lib/library"
import { type EpisodeChoice, placementsWithStarts, startOn, type Starts } from "~/lib/placements"
import { type Assignment, type Programme, useChange, useChannels, useProgramme } from "~/lib/queries"
import { ChannelChecklist, LoadedEpisodes, StartingEpisodes } from "./channel-choices"
import { EpisodeSelector } from "./episode-selector"
import { ErrorNote } from "./notices"
import { Button } from "./ui/button"
import { ConfirmDialog, Dialog, DialogActions } from "./ui/dialog"

/** What a Parent can change about an approved programme. Each calls `onDone` with what to tell the Parent. */

interface ProgrammeDialogProps {
  readonly programme: Programme
  readonly onDone: (message: string) => void
  readonly onClose: () => void
}

export function RemoveDialog({ programme, onDone, onClose }: ProgrammeDialogProps) {
  const { secret } = useHousehold()
  const { type, title } = programme

  const remove = useChange(() => removeProgramme({ data: { secret, programmeId: programme.id } }), {
    onDone: () => onDone(`${title} removed from the Approved Library.`),
  })

  return (
    <ConfirmDialog
      title={`Remove ${title}?`}
      description={`This removes “${title}” from the Approved Library and future ${type === "show" ? "TV" : "Movie"} Channel selections. Current playback is not interrupted.`}
      confirmLabel={`Remove ${type}`}
      busyLabel="Removing…"
      fallback={`The ${type} could not be removed. Try again.`}
      change={remove}
      onClose={onClose}
    />
  )
}

interface ProgressDialogProps extends ProgrammeDialogProps {
  readonly assignment: Assignment
}

export function ProgressDialog({ programme, assignment, onDone, onClose }: ProgressDialogProps) {
  const { secret } = useHousehold()
  const { channelId, nextVideoId } = assignment
  // Undefined until the Parent touches it. Null once a season is picked and its episode is not yet.
  const [chosen, setChosen] = useState<string | null>()
  const detail = useProgramme(programme.id, { isEnabled: true })
  const isRestart = isFinished(programme, assignment)

  /** The episode that is next now, or the first one for a show that has finished. */
  const present = (episodes: ReadonlyArray<EpisodeChoice>) => nextVideoId ?? startOn(channelId, new Map(), episodes)

  const selected = chosen === undefined ? present(detail.data?.episodes ?? []) : chosen

  const correct = useChange(
    (videoId: string) => setShowProgress({ data: { secret, channelId, programmeId: programme.id, videoId } }),
    {
      onDone: () =>
        onDone(
          isRestart
            ? `${programme.title} restarted. Future TV selections repaired.`
            : `${programme.title} Show Progress corrected. Future TV selections repaired.`,
        ),
    },
  )

  return (
    <Dialog
      ident="Show Progress"
      title={isRestart ? `Restart ${programme.title}` : `Correct ${programme.title}`}
      description="Choose the next episode the TV Channel should schedule. The Current Programme and active playback are not interrupted."
      isWide
      isBusy={correct.isPending}
      onClose={onClose}
    >
      <LoadedEpisodes query={detail}>
        {({ episodes }) =>
          episodes.length === 0 ? (
            <ErrorNote>No regular released episodes are available.</ErrorNote>
          ) : (
            <EpisodeSelector
              episodes={episodes}
              value={selected}
              legend={isRestart ? "Choose restart Show Progress" : "Choose corrected Show Progress"}
              help={
                isRestart
                  ? `Restart ${programme.title} from S01E01, or choose another released episode.`
                  : "The current Show Progress is selected. Choose a season, then a released episode."
              }
              isDisabled={correct.isPending}
              onChange={setChosen}
            />
          )
        }
      </LoadedEpisodes>
      <ErrorNote data-testid={testIds.dialog.error}>
        {messageFor(correct.error, "Show Progress could not be corrected. Try again.")}
      </ErrorNote>
      <DialogActions isBusy={correct.isPending} onCancel={onClose}>
        <Button
          data-testid={testIds.dialog.confirm}
          disabled={correct.isPending || !detail.data || selected === null}
          onClick={() => selected !== null && correct.mutate(selected)}
        >
          <SaveLabel isPending={correct.isPending}>{isRestart ? "Restart show" : "Save Show Progress"}</SaveLabel>
        </Button>
      </DialogActions>
    </Dialog>
  )
}

export function ManageChannelsDialog({ programme, onDone, onClose }: ProgrammeDialogProps) {
  const { secret } = useHousehold()
  const { type, title, assignments } = programme
  const channels = useChannels(channelTypeFor(type))
  const [selected, setSelected] = useState<ReadonlyArray<string>>(assignments.map((assignment) => assignment.channelId))
  const [starts, setStarts] = useState<Starts>(new Map())
  const kept = selected.filter((id) => assignments.some((assignment) => assignment.channelId === id))
  const added = selected.filter((id) => !kept.includes(id))
  const needsStarts = type === "show" && added.length > 0
  const detail = useProgramme(programme.id, { isEnabled: needsStarts })
  const episodes = detail.data?.episodes ?? []
  const addedPlacements = needsStarts ? placementsWithStarts(added, starts, episodes) : added.map((channelId) => ({ channelId }))
  const placements = addedPlacements && [...kept.map((channelId) => ({ channelId })), ...addedPlacements]

  const save = useChange(
    (chosen: NonNullable<typeof placements>) =>
      setPlacements({ data: { secret, programmeId: programme.id, placements: chosen } }),
    {
      onDone: (_, chosen) =>
        onDone(chosen.length === 0 ? `${title} removed from the Approved Library.` : `${title} Channel Assignments updated.`),
    },
  )

  return (
    <Dialog
      title={`Assign ${title} to Channels`}
      description="Each assignment keeps its own progress and playback state. Saving with none selected removes the programme from the Approved Library."
      isBusy={save.isPending}
      onClose={onClose}
    >
      <ChannelChecklist
        legend="Channels"
        channels={channels.data ?? []}
        selected={selected}
        isDisabled={save.isPending}
        onChange={setSelected}
      >
        {channels.data ? null : (
          <p className="text-sm text-muted-foreground" role="status">
            {channels.isError ? messageFor(channels.error, "Channels could not be loaded.") : "Loading Channels…"}
          </p>
        )}
      </ChannelChecklist>
      {needsStarts ? (
        <LoadedEpisodes query={detail}>
          {(loaded) => (
            <StartingEpisodes
              title={title}
              channels={(channels.data ?? []).filter((channel) => added.includes(channel.id))}
              episodes={loaded.episodes}
              starts={starts}
              isDisabled={save.isPending}
              onChange={setStarts}
            />
          )}
        </LoadedEpisodes>
      ) : null}
      <ErrorNote data-testid={testIds.dialog.error}>
        {messageFor(save.error, "Channel Assignments could not be updated.")}
      </ErrorNote>
      <DialogActions isBusy={save.isPending} onCancel={onClose}>
        <Button
          data-testid={testIds.dialog.confirm}
          disabled={save.isPending || !channels.data || !placements}
          onClick={() => placements && save.mutate(placements)}
        >
          <SaveLabel isPending={save.isPending}>{selected.length === 0 ? "Remove from Library" : "Save Assignments"}</SaveLabel>
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function SaveLabel({ isPending, children }: { readonly isPending: boolean; readonly children: string }) {
  return isPending ? "Saving…" : children
}
