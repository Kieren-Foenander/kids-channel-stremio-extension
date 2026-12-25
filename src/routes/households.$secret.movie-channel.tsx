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
import { done, NO_STATUS, StatusLine } from "~/components/notices"
import { PreviewList } from "~/components/preview-list"
import { Button } from "~/components/ui/button"
import { ConfirmDialog } from "~/components/ui/dialog"
import { testIds } from "~/domain/test-ids"
import { resetMovies } from "~/functions/api"
import { counted } from "~/lib/format"
import { useHousehold } from "~/lib/household"
import { useChange, useMovieChannel } from "~/lib/queries"

interface Search {
  readonly channel?: string
}

export const Route = createFileRoute("/households/$secret/movie-channel")({
  validateSearch: ({ channel }): Search => (Predicate.isString(channel) ? { channel } : {}),
  component: MovieChannelPage,
})

const MOVIES_SHOWN = 6

function MovieChannelPage() {
  const navigate = Route.useNavigate()

  return (
    <ChannelPage
      type="movie"
      selectedId={Route.useSearch().channel}
      onSelect={(channel) => void navigate({ search: { channel }, replace: true })}
    >
      {({ id }) => <MovieChannel key={id} channelId={id} />}
    </ChannelPage>
  )
}

interface ResetDialogProps {
  readonly channelId: string
  readonly onDone: () => void
  readonly onClose: () => void
}

function ResetDialog({ channelId, onDone, onClose }: ResetDialogProps) {
  const { secret } = useHousehold()

  return (
    <ConfirmDialog
      title="Reset movie rotation?"
      description="Every approved movie will return to the remaining rotation. The Current Programme will not be interrupted."
      confirmLabel="Reset rotation"
      busyLabel="Resetting…"
      fallback="The Movie Channel could not be changed. Check your connection and try again."
      change={useChange(() => resetMovies({ data: { secret, channelId } }), { onDone })}
      onClose={onClose}
    />
  )
}

function MovieChannel({ channelId }: { readonly channelId: string }) {
  const [status, setStatus] = useState(NO_STATUS)
  const [isConfirming, setIsConfirming] = useState(false)

  return (
    <LoadedChannel query={useMovieChannel(channelId)}>
      {({ rotation: [current, ...remaining], recentPlayback }) => (
        <>
          <OnNow
            type="movie"
            programme={
              current
                ? { title: current.title, detail: current.releaseInfo ?? "Ready to resume in Stremio", poster: current.poster }
                : null
            }
            emptyTitle="Nothing selected"
            emptyDetail="Add an approved movie to start the Movie Channel."
            data-testid={testIds.movieChannel.current}
            data-value={current?.imdbId ?? ""}
          />

          <section>
            <ListHeading aside={<ListCount>{counted(remaining.length, "movie")}</ListCount>}>Remaining rotation</ListHeading>
            {remaining.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {current
                  ? "No movies remain after the Current Programme."
                  : "No movies are available. Add movies in the Approved Library."}
              </p>
            ) : (
              <PreviewList items={remaining} label="Remaining rotation" shown={MOVIES_SHOWN} noun="movies">
                {(movie, index) => (
                  <ListedProgramme
                    key={movie.position}
                    title={movie.title}
                    detail={movie.releaseInfo}
                    place={index + 1}
                    data-testid={testIds.movieChannel.remaining(movie.imdbId)}
                  />
                )}
              </PreviewList>
            )}
          </section>

          <RecentPlayback items={recentPlayback} />

          <ChannelAction
            title="Reset movie rotation"
            description="Return every approved movie to the remaining rotation without interrupting the Current Programme."
          >
            <Button
              variant="outline"
              className="max-sm:w-full"
              data-testid={testIds.movieChannel.reset}
              disabled={!current}
              onClick={() => setIsConfirming(true)}
            >
              Reset rotation
            </Button>
          </ChannelAction>

          <StatusLine {...status} />

          {isConfirming ? (
            <ResetDialog
              channelId={channelId}
              onDone={() => {
                setStatus(
                  done("Movie rotation reset without interrupting the Current Programme. Restart Stremio to refresh the Channel."),
                )
                setIsConfirming(false)
              }}
              onClose={() => setIsConfirming(false)}
            />
          ) : null}
        </>
      )}
    </LoadedChannel>
  )
}
