import { describe } from "@e2e-dev/web"
import { FIELD_STATES, STATUS_STATES } from "../../src/domain/test-ids"
import { createHousehold, expect, freshTest, go, lock, PIN, test, testIds, tryPin } from "./support"

/** Making a Household, getting in and out of it, and deleting it. */

const OTHER_PIN = "135791"

describe("a Household", { platforms: ["web"] }, () => {
  freshTest("is made with a PIN of six digits, and can be installed", { tags: ["smoke"] }, async ({ app, screen }) => {
    await app.open("/")
    await screen.getByTestId(testIds.create.pin).fill("123")
    await screen.getByTestId(testIds.create.submit).tap()
    await expect(screen.getByTestId(testIds.field.error(testIds.create.pin))).toHaveAttribute("data-state", FIELD_STATES.refused)

    await createHousehold({ app, screen })

    // The address holds the Household's secret, so only what became of it may show in a failure.
    const link = await screen.getByTestId(testIds.installation.install).getAttribute("href")
    const manifest = await fetch(link?.replace(/^stremio:/, new URL(app.baseUrl).protocol) ?? app.baseUrl)

    expect(link?.startsWith("stremio://") ?? false, "The install link opens Stremio").toBe(true)
    expect(manifest.headers.get("content-type")?.startsWith("application/json") ?? false, "The install link leads to a manifest").toBe(true)

    await screen.getByTestId(testIds.onboarding.continue).tap()
    await expect(screen.getByTestId(testIds.nav.sidebar)).toBeVisible()
  })

  freshTest("that does not exist has a page that says so", { tags: ["smoke"] }, async ({ app, screen }) => {
    await app.open("/households/no-such-household")
    await expect(screen.getByTestId(testIds.notFound.household)).toBeVisible()
  })

  test("locks, refuses a wrong PIN, and opens with the right one", { tags: ["smoke"] }, async ({ browser, screen }) => {
    await lock(screen)
    await tryPin(screen, OTHER_PIN)
    await expect(screen.getByTestId(testIds.field.error(testIds.unlock.pin))).toHaveAttribute("data-state", FIELD_STATES.refused)

    await tryPin(screen, PIN)
    await expect(screen.getByTestId(testIds.nav.sidebar)).toBeVisible()

    await browser.reload()
    await expect(screen.getByTestId(testIds.nav.sidebar)).toBeVisible()
  })

  test("changes its PIN, and the old one stops working", { tags: ["smoke"] }, async ({ screen }) => {
    await go(screen, "settings")
    await screen.getByTestId(testIds.settings.currentPin).fill(PIN)
    await screen.getByTestId(testIds.settings.newPin).fill(OTHER_PIN)
    await screen.getByTestId(testIds.settings.changePin).tap()
    await expect(screen.getByTestId(testIds.settings.pin).getByTestId(testIds.notice.status)).toHaveAttribute("data-state", STATUS_STATES.done)

    await lock(screen)
    await tryPin(screen, PIN)
    await expect(screen.getByTestId(testIds.field.error(testIds.unlock.pin))).toHaveAttribute("data-state", FIELD_STATES.refused)

    await tryPin(screen, OTHER_PIN)
    await expect(screen.getByTestId(testIds.nav.sidebar)).toBeVisible()
  })

  test("is deleted with its PIN and the word DELETE, and is then gone", { tags: ["smoke"] }, async ({ browser, screen }) => {
    const pin = screen.getByTestId(testIds.settings.deletePin)
    const confirmation = screen.getByTestId(testIds.settings.deleteConfirmation)

    await go(screen, "settings")
    await screen.getByTestId(testIds.settings.deleteHousehold).tap()
    await pin.fill(OTHER_PIN)
    await confirmation.fill("delete")
    await screen.getByTestId(testIds.dialog.confirm).tap()
    await expect(screen.getByTestId(testIds.field.error(testIds.settings.deleteConfirmation))).toHaveAttribute("data-state", FIELD_STATES.refused)

    await confirmation.fill("DELETE")
    await screen.getByTestId(testIds.dialog.confirm).tap()
    await expect(screen.getByTestId(testIds.field.error(testIds.settings.deletePin))).toHaveAttribute("data-state", FIELD_STATES.refused)

    await pin.fill(PIN)
    await screen.getByTestId(testIds.dialog.confirm).tap()
    await expect(screen.getByTestId(testIds.deleted.screen)).toBeVisible()

    await browser.reload()
    await expect(screen.getByTestId(testIds.notFound.household)).toBeVisible()
  })
})
