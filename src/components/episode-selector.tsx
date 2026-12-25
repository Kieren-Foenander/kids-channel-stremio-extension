import { useId, useState } from "react"
import { testIds } from "~/domain/test-ids"
import { episodeChoice } from "~/lib/format"
import type { EpisodeChoice } from "~/lib/placements"
import { NativeSelect } from "./ui/native-select"

interface EpisodeSelectorProps {
  readonly episodes: ReadonlyArray<EpisodeChoice>
  /** The chosen episode's id, or null while there is none. */
  readonly value: string | null
  readonly onChange: (episodeId: string | null) => void
  readonly legend: string
  readonly help: string
  readonly isDisabled: boolean
}

/** Chooses a season and then one of its episodes. */
export function EpisodeSelector({ episodes, value, onChange, legend, help, isDisabled }: EpisodeSelectorProps) {
  // Only for the time between choosing a season and choosing its episode. After that the episode says it.
  const [openedSeason, setOpenedSeason] = useState<number | null>(null)
  const id = useId()
  const season = episodes.find((episode) => episode.id === value)?.season ?? openedSeason
  const seasons = [...new Set(episodes.map((episode) => episode.season))].toSorted((left, right) => left - right)

  return (
    <fieldset className="min-w-0 rounded-[4px] border p-4" disabled={isDisabled} aria-describedby={`${id}-help`}>
      <legend className="px-1 text-sm font-bold">{legend}</legend>
      <p id={`${id}-help`} className="mb-3 text-sm leading-relaxed text-muted-foreground">
        {help}
      </p>
      <div className="grid gap-3 sm:grid-cols-[minmax(7rem,0.35fr)_minmax(0,1fr)]">
        <div>
          <label htmlFor={`${id}-season`} className="mb-1.5 block text-sm font-semibold">
            Season
          </label>
          <NativeSelect
            id={`${id}-season`}
            value={season ?? ""}
            data-testid={testIds.episodes.season}
            onChange={(event) => {
              setOpenedSeason(event.target.value === "" ? null : Number(event.target.value))
              onChange(null)
            }}
          >
            <option value="">Choose a season</option>
            {seasons.map((number) => (
              <option key={number} value={number}>
                Season {number}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <label htmlFor={`${id}-episode`} className="mb-1.5 block text-sm font-semibold">
            Episode
          </label>
          <NativeSelect
            id={`${id}-episode`}
            value={value ?? ""}
            disabled={season === null}
            data-testid={testIds.episodes.episode}
            onChange={(event) => {
              setOpenedSeason(season)
              onChange(event.target.value === "" ? null : event.target.value)
            }}
          >
            <option value="">Choose an episode</option>
            {episodes
              .filter((episode) => episode.season === season)
              .map((episode) => (
                <option key={episode.id} value={episode.id}>
                  {episodeChoice(episode)}
                </option>
              ))}
          </NativeSelect>
        </div>
      </div>
    </fieldset>
  )
}
