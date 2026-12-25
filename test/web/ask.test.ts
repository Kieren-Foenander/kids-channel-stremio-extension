import { describe, expect, it } from "vitest"
import { ask, messageFor, RefusedError } from "~/lib/ask"

const refuse = (isLocked: boolean) => ask(Promise.resolve({ ok: false, message: "That PIN is not right.", isLocked, isFault: false }))

describe("ask", () => {
  it("gives the value of an answer", async () => {
    expect(await ask(Promise.resolve({ ok: true, value: 3 }))).toBe(3)
  })

  it("throws what a refusal said, and whether the page is locked", async () => {
    await expect(refuse(false)).rejects.toMatchObject({ message: "That PIN is not right.", isLocked: false })
    await expect(refuse(true)).rejects.toMatchObject({ isLocked: true })
  })
})

describe("messageFor", () => {
  it("shows a refusal in the server's words, and any other failure in the page's own", () => {
    expect(messageFor(null, "Try again.")).toBe("")
    expect(messageFor(new RefusedError("Too many attempts.", { isLocked: false, isFault: false }), "Try again.")).toBe("Too many attempts.")
    expect(messageFor(new TypeError("Failed to fetch"), "Try again.")).toBe("Try again.")
  })
})
