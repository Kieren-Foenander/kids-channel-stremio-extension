import { createContext, useContext } from "react"

interface HouseholdPage {
  readonly secret: string
  /** Tells the Parent that Stremio shows the change only after a restart. */
  readonly announceRestart: () => void
}

export const HouseholdContext = createContext<HouseholdPage | null>(null)

/** The Household whose Parent Page this is. */
export const useHousehold = (): HouseholdPage => {
  const household = useContext(HouseholdContext)

  if (!household) throw new Error("useHousehold is for the pages inside ParentShell")

  return household
}
