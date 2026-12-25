import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { ChannelType, ProgrammeType } from "~/domain/content"
import {
  getChannelProgrammes,
  getLibrary,
  getMovieChannel,
  getOverview,
  getPreparation,
  getProgramme,
  getTitle,
  getTorBox,
  getTvChannel,
  listChannels,
  type Outcome,
  searchTitles,
} from "~/functions/api"
import { type Answer, ask } from "./ask"
import { useHousehold } from "./household"

/** What the pages load, and how a change makes them load it again. */

export type Channel = Answer<typeof listChannels>[number]

export type Programme = Answer<typeof getLibrary>[number]

export type Assignment = Programme["assignments"][number]

export type Preparation = NonNullable<Answer<typeof getPreparation>>

/** Everything of the Household. The session and what Cinemeta answers are kept apart, because no change here touches them. */
const householdKey = (secret: string) => ["household", secret] as const

const channelsKey = (secret: string) => [...householdKey(secret), "channels"] as const

const POLL_MS = 30_000

const POLL_WHILE_PREPARING_MS = 10_000

export const useOverview = () => {
  const { secret } = useHousehold()

  return useQuery({ queryKey: [...householdKey(secret), "overview"], queryFn: () => ask(getOverview({ data: { secret } })) })
}

export const useChannels = (type: ChannelType) => {
  const { secret } = useHousehold()

  return useQuery({
    queryKey: channelsKey(secret),
    queryFn: () => ask(listChannels({ data: { secret } })),
    select: (channels) => channels.filter((channel) => channel.type === type),
  })
}

export const useChannelProgrammes = (channelId: string) => {
  const { secret } = useHousehold()

  return useQuery({
    queryKey: [...householdKey(secret), "channel-programmes", channelId],
    queryFn: () => ask(getChannelProgrammes({ data: { secret, channelId } })),
    staleTime: 0,
  })
}

export const useTvChannel = (channelId: string) => {
  const { secret } = useHousehold()

  return useQuery({
    queryKey: [...householdKey(secret), "tv-channel", channelId],
    queryFn: () => ask(getTvChannel({ data: { secret, channelId } })),
    refetchInterval: POLL_MS,
  })
}

export const usePreparation = (channelId: string) => {
  const { secret } = useHousehold()

  return useQuery({
    queryKey: [...householdKey(secret), "preparation", channelId],
    queryFn: () => ask(getPreparation({ data: { secret, channelId } })),
    refetchInterval: ({ state }) => (state.data?.isActive ? POLL_WHILE_PREPARING_MS : POLL_MS),
  })
}

export const useMovieChannel = (channelId: string) => {
  const { secret } = useHousehold()

  return useQuery({
    queryKey: [...householdKey(secret), "movie-channel", channelId],
    queryFn: () => ask(getMovieChannel({ data: { secret, channelId } })),
    refetchInterval: POLL_MS,
  })
}

export const useLibrary = () => {
  const { secret } = useHousehold()

  return useQuery({ queryKey: [...householdKey(secret), "library"], queryFn: () => ask(getLibrary({ data: { secret } })) })
}

export const useProgramme = (programmeId: string, { isEnabled }: { readonly isEnabled: boolean }) => {
  const { secret } = useHousehold()

  return useQuery({
    queryKey: [...householdKey(secret), "programme", programmeId],
    queryFn: () => ask(getProgramme({ data: { secret, programmeId } })),
    enabled: isEnabled,
  })
}

export const useTorBox = () => {
  const { secret } = useHousehold()

  return useQuery({ queryKey: [...householdKey(secret), "torbox"], queryFn: () => ask(getTorBox({ data: { secret } })) })
}

export const useSearch = (query: string) => {
  const { secret } = useHousehold()

  return useQuery({ queryKey: ["cinemeta", "search", query], queryFn: () => ask(searchTitles({ data: { secret, query } })) })
}

export const useTitle = (type: ProgrammeType, imdbId: string, { isEnabled }: { readonly isEnabled: boolean }) => {
  const { secret } = useHousehold()

  return useQuery({
    queryKey: ["cinemeta", "title", type, imdbId],
    queryFn: () => ask(getTitle({ data: { secret, type, imdbId } })),
    enabled: isEnabled,
  })
}

interface ChangeOptions<A, I> {
  readonly onDone?: (answer: A, input: I) => void
  /** Whether Stremio has to be restarted to show the change. */
  readonly needsRestart?: boolean
  /** The list of Channels as the change leaves it, so the page need not wait to be told, or do without. */
  readonly channelsAfter?: (channels: ReadonlyArray<Channel>, answer: A, input: I) => ReadonlyArray<Channel>
  /** A Channel the change deletes. What was loaded of it is not asked for again. */
  readonly deletedChannelId?: string
}

/**
 * A change to the Household. Everything the pages show of it is loaded again, because one change reaches
 * far: a deleted Channel can take programmes out of the library, and a paused show changes a schedule.
 */
export const useChange = <A, I = void>(
  run: (input: I) => Promise<Outcome<A>>,
  { onDone, needsRestart = true, channelsAfter, deletedChannelId }: ChangeOptions<A, I> = {},
) => {
  const queryClient = useQueryClient()
  const { secret, announceRestart } = useHousehold()

  return useMutation({
    mutationFn: (input: I) => ask(run(input)),
    onSuccess: async (answer, input) => {
      if (needsRestart) announceRestart()

      if (channelsAfter) {
        queryClient.setQueryData<ReadonlyArray<Channel>>(channelsKey(secret), (channels) => channels && channelsAfter(channels, answer, input))
      }

      onDone?.(answer, input)

      await queryClient.invalidateQueries({
        queryKey: householdKey(secret),
        predicate: ({ queryKey }) => !queryKey.includes(deletedChannelId),
      })
    },
  })
}
