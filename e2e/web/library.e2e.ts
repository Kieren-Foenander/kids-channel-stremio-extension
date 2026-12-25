import { describe } from "@e2e-dev/web"
import { videoKey } from "../../src/domain/test-ids"
import { E2E_MOVIES, E2E_SHOW } from "../../tools/e2e/constants"
import { approveMovies, approveShow, expect, go, search, test, testIds } from "./support"

/** The Approved Library: what gets into it, and out again. */

const [{ imdbId: MOVIE }] = E2E_MOVIES

describe("the Approved Library", { platforms: ["web"] }, () => {
  test("takes a show and a movie from a search, and lets the movie go", async ({ screen }) => {
    const shows = screen.getByTestId(testIds.overview.approvedShows)
    const movies = screen.getByTestId(testIds.overview.approvedMovies)

    await search(screen)
    await approveShow(screen, E2E_SHOW.imdbId, { season: 2, episode: 2 })
    await approveMovies(screen, [MOVIE])
    await expect(screen.getByTestId(testIds.notice.restart)).toBeVisible()

    // Every page has the change, without loading the app again.
    await go(screen, "overview")
    await expect(shows).toHaveAttribute("data-value", "1")
    await expect(movies).toHaveAttribute("data-value", "1")
    await go(screen, "tv-channel")
    await expect(screen.getByTestId(testIds.tvChannel.current)).toHaveAttribute("data-value", videoKey(`${E2E_SHOW.imdbId}:2:2`))

    await go(screen, "approved-library")
    await expect(screen.getByTestId(testIds.library.programme(E2E_SHOW.imdbId))).toBeVisible()
    await screen.getByTestId(testIds.typeTabs.tab("movie")).tap()
    await screen.getByTestId(testIds.library.programme(MOVIE)).getByTestId(testIds.library.remove).tap()
    await screen.getByTestId(testIds.dialog.confirm).tap()
    await expect(screen.getByTestId(testIds.library.programme(MOVIE))).toHaveCount(0)
    await expect(screen.getByTestId(testIds.library.empty)).toBeVisible()

    await go(screen, "overview")
    await expect(shows).toHaveAttribute("data-value", "1")
    await expect(movies).toHaveAttribute("data-value", "0")
  })
})
