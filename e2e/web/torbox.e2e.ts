import { describe } from "@e2e-dev/web"
import { STATUS_STATES, TORBOX_STATES } from "../../src/domain/test-ids"
import { E2E_TORBOX_TOKEN } from "../../tools/e2e/constants"
import { expect, test, testIds } from "./support"

describe("TorBox", { platforms: ["web"] }, () => {
  test("is connected with a token it accepts, and disconnected, on a phone", async ({ browser, screen }) => {
    const torbox = screen.getByTestId(testIds.settings.torbox)

    await browser.setViewport({ width: 390, height: 844 })
    await screen.getByTestId(testIds.nav.openMenu).tap()
    await screen.getByTestId(testIds.nav.menu).getByTestId(testIds.nav.link("settings")).tap()
    await expect(torbox).toHaveAttribute("data-state", TORBOX_STATES.disconnected)

    await screen.getByTestId(testIds.settings.torboxToken).fill("not-a-token")
    await screen.getByTestId(testIds.settings.connectTorbox).tap()
    await expect(torbox.getByTestId(testIds.notice.status)).toHaveAttribute("data-state", STATUS_STATES.failed)
    await expect(torbox).toHaveAttribute("data-state", TORBOX_STATES.disconnected)

    await screen.getByTestId(testIds.settings.torboxToken).fill(E2E_TORBOX_TOKEN)
    await screen.getByTestId(testIds.settings.connectTorbox).tap()
    await expect(torbox).toHaveAttribute("data-state", TORBOX_STATES.connected)
    // The token is never shown again.
    await expect(screen.getByTestId(testIds.settings.torboxToken)).toHaveValue("")

    await screen.getByTestId(testIds.settings.disconnectTorbox).tap()
    await expect(torbox).toHaveAttribute("data-state", TORBOX_STATES.disconnected)
  })
})
