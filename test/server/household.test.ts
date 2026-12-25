import { Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Access from "~/server/access"
import { issueSession } from "~/server/crypto"
import * as Households from "~/server/households"
import { networkOf } from "~/server/households"
import { addShow, addSource, approve, type Home, makeServer, PIN, type TestServer } from "./harness"

let server: TestServer
let home: Home

beforeEach(async () => {
  server = makeServer()
  home = await server.household()
})

afterEach(() => server[Symbol.asyncDispose]())

const unlock = (pin: string, address = "198.51.100.1") =>
  server.run(Access.unlock(home.secret, pin, address).pipe(Effect.as("unlocked"), Effect.catch((error) => Effect.succeed(error._tag))))

describe("the PIN", () => {
  it("unlocks the Parent Page, and another does not", async () => {
    expect(await unlock(PIN)).toBe("unlocked")
    expect(await unlock("000000")).toBe("Invalid")
  })

  it("locks an address out after five tries, even with the right PIN, for fifteen minutes", async () => {
    for (let index = 0; index < 5; index += 1) expect(await unlock("000000")).toBe("Invalid")

    expect(await unlock(PIN)).toBe("TooManyAttempts")
    expect(await unlock(PIN, "198.51.100.2")).toBe("unlocked")

    server.wait({ minutes: 16 })
    expect(await unlock(PIN)).toBe("unlocked")
  })

  it("counts tries that are sent all at once", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => unlock("000000")))

    expect(results.filter((result) => result === "Invalid")).toHaveLength(5)
  })

  it("counts a home's whole IPv6 network as one address, and all addresses together", async () => {
    expect(networkOf("2001:db8:1:2::1")).toBe(networkOf("2001:db8:1:2:ffff::9"))
    expect(networkOf("2001:db8:1:3::1")).not.toBe(networkOf("2001:db8:1:2::1"))

    for (let index = 0; index < 30; index += 1) await unlock("000000", `198.51.100.${index}`)

    expect(await unlock(PIN, "192.0.2.1")).toBe("TooManyAttempts")
  })

  it("is not even looked at when the rate limit says no", async () => {
    server.limited.add(`pin:${home.id}`)

    expect(await unlock(PIN)).toBe("TooManyAttempts")
  })
})

describe("a Parent session", () => {
  const hasSession = async (token: string | undefined, secret = home.secret) =>
    (await server.run(Access.sessionEndFor(secret, token))) !== null

  it("lasts an hour, for one Household", async () => {
    const token = await server.run(issueSession(home))
    const other = await server.household()

    expect(await hasSession(token)).toBe(true)
    expect(await hasSession(token, other.secret)).toBe(false)
    expect(await hasSession(undefined)).toBe(false)
    expect(await hasSession(`${token}x`)).toBe(false)

    server.wait({ minutes: 61 })
    expect(await hasSession(token)).toBe(false)
  })

  it("ends when the PIN changes", async () => {
    const token = await server.run(issueSession(home))
    const changed = await server.run(Households.changePin(home, { currentPin: PIN, newPin: "135791" }, "198.51.100.1"))

    expect(await hasSession(token)).toBe(false)
    expect(await hasSession(await server.run(issueSession(changed)))).toBe(true)
    expect(await unlock(PIN)).toBe("Invalid")
    expect(await unlock("135791")).toBe("unlocked")
  })
})

describe("deleting a Household", () => {
  it("leaves nothing of it, and takes our torrents out of TorBox", async () => {
    addShow(server, "tt1", "Alpha", 10)
    await approve(home, "show", "tt1")
    await home.call("connectTorBox", { token: "a token" })
    addSource(server, "tt1:1:1")

    const channel = await home.channel("tv")

    await home.ask(`play/series/${channel.id}/tt1:1:1`)
    expect(server.outside.torrents).toHaveLength(1)

    await server.run(Access.remove(home, PIN, "198.51.100.1"))
    await server.settle()

    expect(server.stopped).toContain(server.runs.at(-1)?.runId)
    expect(server.outside.torrents).toEqual([])
    expect((await home.ask("manifest.json")).status).toBe(404)

    const tables = server.rows("select name from sqlite_master where type = 'table' and sql like '%household_id%'")

    expect(tables.length).toBeGreaterThan(5)

    for (const { name } of tables) expect(server.rows(`select * from "${String(name)}"`), String(name)).toEqual([])
  })

  it("needs the PIN", async () => {
    expect((await server.run(Effect.flip(Access.remove(home, "000000", "198.51.100.1")))).message).toBe("That PIN is not right.")
    expect((await home.ask("manifest.json")).status).toBe(200)
  })
})

describe("TorBox", () => {
  it("keeps the token sealed", async () => {
    await home.call("connectTorBox", { token: "a very recognisable token" })

    expect((await home.call("getTorBox", {})).connectedAt).not.toBeNull()
    expect(JSON.stringify(server.rows("select * from households"))).not.toContain("recognisable")

    await home.call("disconnectTorBox", {})
    expect((await home.call("getTorBox", {})).connectedAt).toBeNull()
  })

  it("does not keep a token TorBox refuses, or one it cannot check", async () => {
    server.outside.rejectedTokens.add("bad")
    expect(await home.refusal("connectTorBox", { token: "bad" })).toBe("TorBox rejected this token. Check it and try again.")

    server.outside.broken.set("torbox", 500)
    expect(await home.refusal("connectTorBox", { token: "good" })).toBe("TorBox is not answering right now. Try again shortly.")
    expect((await home.call("getTorBox", {})).connectedAt).toBeNull()
  })
})
