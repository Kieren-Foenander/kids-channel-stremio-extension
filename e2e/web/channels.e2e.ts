import { describe } from "@e2e-dev/web"
import { ASSIGNMENT_STATES, STATUS_STATES, videoKey } from "../../src/domain/test-ids"
import { E2E_MOVIES, E2E_SHOW } from "../../tools/e2e/constants"
import { approveMovies, approveShow, expect, go, search, test, testIds } from "./support"

/** The Channels: having several, and what each plays. */

const [{ imdbId: FIRST_MOVIE }, { imdbId: SECOND_MOVIE }] = E2E_MOVIES

const video = (season: number, episode: number) => videoKey(`${E2E_SHOW.imdbId}:${season}:${episode}`)

describe("Channels", { platforms: ["web"] }, () => {
  test("are made, renamed and deleted, down to none", { tags: ["smoke"] }, async ({ screen }) => {
    const choice = screen.getByTestId(testIds.channels.choice)
    const count = screen.getByTestId(testIds.channels.count)
    const name = screen.getByTestId(testIds.channels.name)
    const confirm = screen.getByTestId(testIds.dialog.confirm)

    await go(screen, "tv-channel")
    await expect(count).toHaveAttribute("data-value", "1")
    const first = await choice.inputValue()

    await screen.getByTestId(testIds.channels.create).tap()
    await name.fill("Weekend")
    await confirm.tap()
    await expect(count).toHaveAttribute("data-value", "2")
    // The page goes to the new Channel.
    await expect(choice).not.toHaveValue(first)

    await screen.getByTestId(testIds.channels.rename).tap()
    await expect(name).toHaveValue("Weekend")
    await name.fill("Holidays")
    await confirm.tap()
    await expect(name).toHaveCount(0)
    await screen.getByTestId(testIds.channels.rename).tap()
    await expect(name).toHaveValue("Holidays")
    await screen.getByTestId(testIds.dialog.cancel).tap()

    await screen.getByTestId(testIds.channels.delete).tap()
    await confirm.tap()
    await expect(count).toHaveAttribute("data-value", "1")
    await expect(choice).toHaveValue(first)

    await screen.getByTestId(testIds.channels.delete).tap()
    await confirm.tap()
    await expect(screen.getByTestId(testIds.channels.empty)).toBeVisible()
  })

  test("play a show in order, from where the Parent puts it", async ({ screen }) => {
    const current = screen.getByTestId(testIds.tvChannel.current)
    const status = screen.getByTestId(testIds.notice.status)
    const assignment = screen.getByTestId(testIds.library.programme(E2E_SHOW.imdbId))

    await search(screen)
    await approveShow(screen, E2E_SHOW.imdbId)

    await go(screen, "tv-channel")
    await expect(current).toHaveAttribute("data-value", video(1, 1))
    await expect(screen.getByTestId(testIds.tvChannel.scheduled(video(1, 2)))).toBeVisible()
    const channel = await screen.getByTestId(testIds.channels.choice).inputValue()
    const onChannel = assignment.getByTestId(testIds.library.assignment(channel))

    await screen.getByTestId(testIds.tvChannel.regenerate).tap()
    await screen.getByTestId(testIds.dialog.confirm).tap()
    await expect(status).toHaveAttribute("data-state", STATUS_STATES.done)
    await expect(current).toHaveAttribute("data-value", video(1, 1))

    await go(screen, "approved-library")
    await expect(onChannel).toHaveAttribute("data-state", ASSIGNMENT_STATES.playing)
    await onChannel.getByTestId(testIds.library.pause).tap()
    await expect(onChannel).toHaveAttribute("data-state", ASSIGNMENT_STATES.paused)

    // With its only show paused, the Channel has nothing to play.
    await go(screen, "tv-channel")
    await expect(current).toHaveAttribute("data-value", "")

    await go(screen, "approved-library")
    await onChannel.getByTestId(testIds.library.progress).tap()
    await screen.getByTestId(testIds.episodes.season).selectOption({ value: "2" })
    // The season stays while its episode is still to be chosen.
    await expect(screen.getByTestId(testIds.episodes.season)).toHaveValue("2")
    await expect(screen.getByTestId(testIds.dialog.confirm)).toBeDisabled()
    await screen.getByTestId(testIds.episodes.episode).selectOption({ value: `${E2E_SHOW.imdbId}:2:1` })
    await screen.getByTestId(testIds.dialog.confirm).tap()
    await expect(screen.getByTestId(testIds.dialog.confirm)).toHaveCount(0)

    await onChannel.getByTestId(testIds.library.pause).tap()
    await expect(onChannel).toHaveAttribute("data-state", ASSIGNMENT_STATES.playing)
    await go(screen, "tv-channel")
    await expect(current).toHaveAttribute("data-value", video(2, 1))
  })

  test("play each movie once, and start over when reset", async ({ screen }) => {
    const current = screen.getByTestId(testIds.movieChannel.current)

    await search(screen)
    await approveMovies(screen, [FIRST_MOVIE, SECOND_MOVIE])

    await go(screen, "movie-channel")
    await expect(current).toHaveAttribute("data-value", /^tt\d+$/)
    const playing = await current.getAttribute("data-value")
    const next = screen.getByTestId(testIds.movieChannel.remaining(playing === FIRST_MOVIE ? SECOND_MOVIE : FIRST_MOVIE))

    await expect(next).toBeVisible()

    await screen.getByTestId(testIds.movieChannel.reset).tap()
    await screen.getByTestId(testIds.dialog.confirm).tap()
    await expect(screen.getByTestId(testIds.notice.status)).toHaveAttribute("data-state", STATUS_STATES.done)
    await expect(current).toHaveAttribute("data-value", playing ?? "")
    await expect(next).toBeVisible()
  })
})
