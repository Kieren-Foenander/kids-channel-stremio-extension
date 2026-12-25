import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getSession } from "~/functions/api"
import { ask } from "./ask"
import { type Session, sessionAfter, sessionKey } from "./session"

const MINUTE = 60_000

/** Asks again when the session should be over. A browser whose clock is ahead asks once a minute instead. */
const untilEnd = (session: Session | undefined): number | false =>
  session?.state === "open" ? Math.max(MINUTE, session.endsAt - Date.now() + 1000) : false

export const useSession = (secret: string) => {
  const queryClient = useQueryClient()

  return useQuery({
    queryKey: sessionKey(secret),
    queryFn: async () => {
      const { endsAt } = await ask(getSession({ data: { secret } }))

      return sessionAfter(queryClient.getQueryData<Session>(sessionKey(secret)), endsAt)
    },
    enabled: ({ state }) => state.data?.state !== "deleted",
    refetchInterval: ({ state }) => untilEnd(state.data),
    retry: false,
    staleTime: 0,
  })
}
