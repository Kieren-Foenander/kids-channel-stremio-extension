import type { UseQueryResult } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { testIds } from "~/domain/test-ids"
import { messageFor } from "~/lib/ask"
import { type EpisodeChoice, startOn, type Starts, withStart } from "~/lib/placements"
import type { Channel } from "~/lib/queries"
import { EpisodeSelector } from "./episode-selector"
import { Button } from "./ui/button"

/** Which Channels play a programme, and where a show starts on each. */

interface ChannelChecklistProps {
  readonly legend: string
  readonly channels: ReadonlyArray<Channel>
  readonly selected: ReadonlyArray<string>
  readonly isDisabled: boolean
  readonly onChange: (channelIds: ReadonlyArray<string>) => void
  readonly children?: ReactNode
}

export function ChannelChecklist({ legend, channels, selected, isDisabled, onChange, children }: ChannelChecklistProps) {
  return (
    <fieldset className="grid gap-2 rounded-[4px] border p-4" disabled={isDisabled}>
      <legend className="px-1 text-sm font-semibold">{legend}</legend>
      {channels.map(({ id, name }) => (
        <label key={id} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={selected.includes(id)}
            data-testid={testIds.library.channel(id)}
            onChange={(event) => onChange(event.target.checked ? [...selected, id] : selected.filter((each) => each !== id))}
          />
          {name}
        </label>
      ))}
      {children}
    </fieldset>
  )
}

interface LoadedEpisodesProps<A> {
  readonly query: UseQueryResult<A, Error>
  readonly children: (loaded: A) => ReactNode
}

/** What a dialog shows of a show, once its episodes are there. */
export function LoadedEpisodes<A>({ query, children }: LoadedEpisodesProps<A>) {
  if (query.data !== undefined) return children(query.data)

  if (!query.isError) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Loading released episodes…
      </p>
    )
  }

  return (
    <div role="alert">
      <p className="text-sm text-destructive">{messageFor(query.error, "Released episodes could not be loaded. Try again.")}</p>
      <Button variant="outline" size="sm" className="mt-3" disabled={query.isFetching} onClick={() => void query.refetch()}>
        Try loading episodes again
      </Button>
    </div>
  )
}

interface StartingEpisodesProps {
  readonly title: string
  readonly channels: ReadonlyArray<Channel>
  readonly episodes: ReadonlyArray<EpisodeChoice>
  readonly starts: Starts
  readonly isDisabled: boolean
  readonly onChange: (starts: Starts) => void
}

export function StartingEpisodes({ title, channels, episodes, starts, isDisabled, onChange }: StartingEpisodesProps) {
  if (episodes.length === 0) {
    return (
      <p className="text-sm text-destructive" role="alert">
        This show has no regular released episodes available to approve.
      </p>
    )
  }

  return channels.map((channel) => (
    <EpisodeSelector
      key={channel.id}
      episodes={episodes}
      value={startOn(channel.id, starts, episodes)}
      legend={`Starting Show Progress for ${channel.name}`}
      help={`Choose a season, then a released regular episode for ${title}.`}
      isDisabled={isDisabled}
      onChange={(episodeId) => onChange(withStart(starts, channel.id, episodeId))}
    />
  ))
}
