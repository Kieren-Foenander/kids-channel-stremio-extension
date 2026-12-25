import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query"
import { RefusedError } from "./ask"
import { endSessions } from "./session"

export const makeQueryClient = (): QueryClient => {
  const onError = (error: Error) => {
    if (error instanceof RefusedError && error.isLocked) endSessions(queryClient)
  }

  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        // The server answers a refusal the same way a second time.
        retry: (failures, error) => !(error instanceof RefusedError) && failures < 1,
      },
    },
  })

  return queryClient
}
