import { test as base } from "@e2e-dev/web"
import { expect, type App, type Screen } from "e2e"
import { APPROVAL_STATES, type Destination, SESSION_STATES, testIds } from "../../src/domain/test-ids"

/**
 * What the browser tests share. Elements are found by test id only (`screen.getByTestId` with an id from
 * src/domain/test-ids.ts), and values are read from `data-state` and `data-value`, never from the words
 * on screen. test/test-ids.test.ts fails the build if a test does otherwise.
 *
 * The app lets one address make 10 Households a minute, and each test makes one. All of them together
 * make 9, so join a new test to one that is here rather than make another.
 */

export { expect, testIds }

export const PIN = "246810"

export interface Page {
  readonly app: App
  readonly screen: Screen
}

/** Makes a Household, up to where its installation is explained. */
export const createHousehold = async ({ app, screen }: Page) => {
  await app.open("/")
  await screen.getByTestId(testIds.create.pin).fill(PIN)
  await screen.getByTestId(testIds.create.submit).tap()
  await expect(screen.getByTestId(testIds.onboarding.session)).toHaveAttribute("data-state", SESSION_STATES.open)
}

/** Goes to a page by the index down the side. The phone's menu, which has the same links, is in the page too. */
export const go = (screen: Screen, destination: Destination) =>
  screen.getByTestId(testIds.nav.sidebar).getByTestId(testIds.nav.link(destination)).tap()

export const lock = async (screen: Screen) => {
  await screen.getByTestId(testIds.nav.sidebar).getByTestId(testIds.nav.lock).tap()
  await expect(screen.getByTestId(testIds.unlock.screen)).toHaveAttribute("data-state", SESSION_STATES.locked)
}

export const tryPin = async (screen: Screen, pin: string) => {
  await screen.getByTestId(testIds.unlock.pin).fill(pin)
  await screen.getByTestId(testIds.unlock.submit).tap()
}

/** Searches Cinemeta. Whatever is typed, its stand-in finds the show and the movies in tools/e2e/constants.ts. */
export const search = async (screen: Screen) => {
  await go(screen, "add-programmes")
  await screen.getByTestId(testIds.search.query).fill("Puddle Lane")
  await screen.getByTestId(testIds.search.submit).tap()
}

/** Approves a show from its first episode, or from another if given one. It starts on the search results. */
export const approveShow = async (screen: Screen, imdbId: string, start?: { readonly season: number; readonly episode: number }) => {
  const result = screen.getByTestId(testIds.search.result(imdbId))

  await result.getByTestId(testIds.search.details).tap()

  if (start) {
    await screen.getByTestId(testIds.episodes.season).selectOption({ value: String(start.season) })
    await screen.getByTestId(testIds.episodes.episode).selectOption({ value: `${imdbId}:${start.season}:${start.episode}` })
  }

  await screen.getByTestId(testIds.dialog.confirm).tap()
  await expect(result).toHaveAttribute("data-state", APPROVAL_STATES.approved)
}

/** Approves movies for the one Movie Channel there is. It starts on the search results. */
export const approveMovies = async (screen: Screen, imdbIds: ReadonlyArray<string>) => {
  await screen.getByTestId(testIds.typeTabs.tab("movie")).tap()

  for (const imdbId of imdbIds) {
    const result = screen.getByTestId(testIds.search.result(imdbId))

    await result.getByTestId(testIds.search.approve).tap()
    await expect(result).toHaveAttribute("data-state", APPROVAL_STATES.approved)
  }
}

/** Tests that start on a page with nothing loaded. */
export const freshTest = base

/** Tests that start on the overview of a new Household, unlocked. */
export const test = base.extend<{ readonly household: void }>({
  household: [
    async ({ app, screen }, use) => {
      await createHousehold({ app, screen })
      await screen.getByTestId(testIds.onboarding.continue).tap()
      await expect(screen.getByTestId(testIds.overview.approvedShows)).toHaveAttribute("data-value", "0")
      await use()
    },
    { auto: true },
  ],
})
