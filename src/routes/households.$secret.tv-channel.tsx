import { createFileRoute } from "@tanstack/react-router"
import { Predicate } from "effect"
import { useState } from "react"
import {
  ChannelAction,
  ChannelPage,
  ListCount,
  ListedProgramme,
  ListHeading,
  LoadedChannel,
  OnNow,
  RecentPlayback,
} from "~/components/channel-page"
import { done, failed, NO_STATUS, StatusLine } from "~/components/notices"
import { PreparationPanel } from "~/components/preparation-panel"
import { StateBadge } from "~/components/state-badge"
import { Button } from "~/components/ui/button"
import { ConfirmDialog } from "~/components/ui/dialog"
import { testIds, videoKey } from "~/domain/test-ids"
import { regenerateTv, undoTv } from "~/functions/api"
import { messageFor } from "~/lib/ask"
import { counted, episodeLabel } from "~/lib/format"
import { useHousehold } from "~/lib/household"
import { useChange, useTvChannel } from "~/lib/queries"

interface Search {
  readonly channel?: string
}

export const Route = createFileRoute("/households/$secret/tv-channel")({
  validateSearch: ({ channel }): Search => (Predicate.isString(channel) ? { channel } : {}),
  component: TvChannelPage,
})

function TvChannelPage() {
  const navigate = Route.useNavigate()

  return (
    <ChannelPage
      type="tv"
      selectedId={Route.useSearch().channel}
      onSelect={(channel) => void navigate({ search: { channel }, replace: true })}
    >
      {({ id }) => <TvChannel key={id} channelId={id} />}
    </ChannelPage>
  )
}

const FAILED = "The TV Channel could not be changed. Check your connection and try again."

interface RegenerateDialogProps {
  readonly channelId: string
  readonly onDone: () => void
  readonly onClose: () => void
}

function RegenerateDialog({ channelId, onDone, onClose }: RegenerateDialogProps) {
  const { secret } = useHousehold()

  return (
    <ConfirmDialog
      title="Regenerate upcoming selections?"
      description="This changes only upcoming TV selections. The Current Programme and Show Progress remain unchanged."
      confirmLabel="Regenerate selections"
      busyLabel="Regenerating…"
      fallback={FAILED}
      change={useChange(() => regenerateTv({ data: { secret, channelId } }), { onDone })}
      onClose={onClose}
    />
  )
}

function TvChannel({ channelId }: { readonly channelId: string }) {
  const { secret } = useHousehold()
  const [status, setStatus] = useState(NO_STATUS)
  const [isConfirming, setIsConfirming] = useState(false)

  const undo = useChange(() => undoTv({ data: { secret, channelId } }), {
    onDone: () => setStatus(done("Most recent advancement undone. Restart Stremio to refresh the Channel.")),
  })

  return (
    <LoadedChannel query={useTvChannel(channelId)}>
      {({ schedule, recentPlayback, canUndo }) => {
        const [current] = schedule

        return (
          <>
            <OnNow
              type="show"
              programme={current ? { title: current.title, detail: episodeLabel(current), poster: current.poster } : null}
              emptyTitle="Nothing scheduled"
              emptyDetail="Add or resume an approved show to start the TV Channel."
              data-testid={testIds.tvChannel.current}
              data-value={current ? videoKey(current.videoId) : ""}
            />

            <PreparationPanel channelId={channelId} />

            <section>
              <ListHeading aside={<ListCount>{counted(schedule.length, "programme")}</ListCount>}>Channel Schedule</ListHeading>
              {schedule.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No programmes are scheduled. Add or resume shows in the Approved Library.
                </p>
              ) : (
                <ol className="divide-y border-y" aria-label="Channel Schedule">
                  {schedule.map((programme, index) => (
                    <ListedProgramme
                      key={programme.position}
                      title={programme.title}
                      detail={episodeLabel(programme)}
                      place={index + 1}
                      isCurrent={programme === current}
                      data-testid={testIds.tvChannel.scheduled(videoKey(programme.videoId))}
                    >
                      {programme === current ? (
                        <StateBadge isCurrent className="ml-auto max-sm:hidden">
                          Current
                        </StateBadge>
                      ) : null}
                    </ListedProgramme>
                  ))}
                </ol>
              )}
            </section>

            <RecentPlayback
              items={recentPlayback.map((item) => ({ title: item.title, detail: episodeLabel(item), playedAt: item.playedAt }))}
              action={
                canUndo ? (
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid={testIds.tvChannel.undo}
                    disabled={undo.isPending}
                    onClick={() => undo.mutate(undefined, { onError: (error) => setStatus(failed(messageFor(error, FAILED))) })}
                  >
                    {undo.isPending ? "Undoing…" : "Undo latest advancement"}
                  </Button>
                ) : null
              }
            />

            <ChannelAction
              title="Regenerate upcoming selections"
              description="Choose a new order for future programmes without interrupting the Current Programme."
            >
              <Button
                variant="outline"
                className="max-sm:w-full"
                data-testid={testIds.tvChannel.regenerate}
                disabled={undo.isPending || schedule.length === 0}
                onClick={() => setIsConfirming(true)}
              >
                Regenerate schedule
              </Button>
            </ChannelAction>

            <StatusLine {...status} />

            {isConfirming ? (
              <RegenerateDialog
                channelId={channelId}
                onDone={() => {
                  setStatus(done("Upcoming TV selections regenerated. Restart Stremio to refresh the Channel."))
                  setIsConfirming(false)
                }}
                onClose={() => setIsConfirming(false)}
              />
            ) : null}
          </>
        )
      }}
    </LoadedChannel>
  )
}
