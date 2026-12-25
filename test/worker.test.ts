import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { toJSONAsync } from "seroval"
import { beforeAll, describe, expect, it } from "vitest"
import { CallInputs } from "~/domain/calls"

/**
 * The Worker as it is deployed: built, and asked over HTTP. The other server tests start behind the
 * session, the headers and the check on where a request comes from, so those are tested here.
 */

interface Worker {
  readonly fetch: (request: Request) => Promise<Response>
}

const SITE = "https://kids.test"

const SAME_SITE = { "sec-fetch-site": "same-origin" }

const PIN = "246810"

let worker: Worker

/** The build names each server function by a hash. */
const functionIds = new Map<string, string>()

/** Input every call accepts, so one that is refused is refused for its session. */
const INPUT = {
  type: "tv",
  name: "A name",
  channelId: "a-channel",
  programmeId: "a-programme",
  videoId: "tt1:1:1",
  isPaused: true,
  query: "alpha",
  imdbId: "tt1",
  placements: [{ channelId: "a-channel" }],
  token: "a-token",
  currentPin: PIN,
  newPin: "135791",
  confirmation: "DELETE",
  pin: PIN,
}

const inputFor = (name: string) => (name === "getTitle" || name === "approve" ? { ...INPUT, type: "show" } : INPUT)

const call = async (name: string, data: Partial<typeof INPUT> & { readonly secret?: string }, { cookie = "", headers = SAME_SITE }: { cookie?: string; headers?: Record<string, string> } = {}) => {
  const response = await worker.fetch(
    new Request(`${SITE}/_serverFn/${functionIds.get(name)}`, {
      method: "POST",
      body: JSON.stringify(await toJSONAsync({ data })),
      headers: { "content-type": "application/json", "x-tsr-serverFn": "true", accept: "application/json", cookie, ...headers },
    }),
  )

  return { status: response.status, headers: response.headers, text: await response.text() }
}

const createHousehold = async () => {
  const { headers, text } = await call("createHousehold", { pin: PIN })
  const [cookie = ""] = headers.getSetCookie()

  return { secret: /[\w-]{43}/.exec(text)?.[0] ?? "", setCookie: cookie, cookie: cookie.split(";")[0] ?? "" }
}

const open = (path: string) => worker.fetch(new Request(SITE + path))

beforeAll(async () => {
  // Vitest's own NODE_ENV would make it a development build, which has no Content-Security-Policy.
  execFileSync("bunx", ["vite", "build", "--logLevel", "error"], { stdio: "inherit", env: { ...process.env, NODE_ENV: "production" } })

  const assets = new URL("../dist/server/assets/", import.meta.url)

  for (const file of readdirSync(assets).filter((name) => name.endsWith(".js"))) {
    for (const [, id = "", name = ""] of readFileSync(new URL(file, assets), "utf8").matchAll(/createServerRpc\(\{\s*id: "([^"]+)",\s*name: "([^"]+)"/g)) {
      functionIds.set(name, id)
    }
  }

  worker = (await import(pathToFileURL("dist/server/server.js").href)).default
}, 60_000)

describe("a call from the Parent Page", () => {
  const names = [...Object.keys(CallInputs), "changePin", "deleteHousehold"]

  it.each(names)("%s is refused without the Household's own session", async (name) => {
    const home = await createHousehold()
    const other = await createHousehold()

    for (const cookie of ["", other.cookie]) {
      const { text } = await call(name, { ...inputFor(name), secret: home.secret }, { cookie })

      expect(text).toContain("session has ended")
    }
  })

  it("is answered with it", async () => {
    const { secret, cookie } = await createHousehold()

    expect((await call("getLibrary", { secret }, { cookie })).text).not.toContain("session has ended")
  })

  it.each([
    ["another site", { "sec-fetch-site": "cross-site" }],
    ["a page that does not say where it is", {}],
  ])("is refused from %s", async (_, headers) => {
    const { secret, cookie } = await createHousehold()

    expect((await call("getLibrary", { secret }, { cookie, headers })).status).toBe(403)
  })

  it("is refused with a PIN that is not six digits", async () => {
    const { headers, text } = await call("createHousehold", { pin: "12" })

    expect(text).toContain("error")
    expect(headers.getSetCookie()).toEqual([])
  })

  it("keeps the session where no script and no other site gets at it", async () => {
    const { setCookie } = await createHousehold()

    for (const flag of [/; HttpOnly/i, /; Secure/i, /; SameSite=Strict/i, /; Max-Age=3600/i]) expect(setCookie).toMatch(flag)
  })
})

describe("a page", () => {
  it("runs only the app's own scripts, and tells no other site its address", async () => {
    const { secret } = await createHousehold()
    const response = await open(`/households/${secret}`)
    const policy = response.headers.get("content-security-policy") ?? ""
    const [, nonce] = /'nonce-([^']+)'/.exec(policy) ?? []
    const inline = [...(await response.text()).matchAll(/<script(?![^>]*\ssrc=)([^>]*)>/g)].map(([, attributes]) => attributes)

    expect(response.status).toBe(200)
    expect(response.headers.get("referrer-policy")).toBe("no-referrer")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).not.toContain("unsafe")
    expect(inline.length).toBeGreaterThan(0)

    for (const attributes of inline) expect(attributes).toContain(`nonce="${nonce}"`)
  })

  it("has a nonce of its own each time", async () => {
    const policies = await Promise.all(["/", "/"].map(async (path) => (await open(path)).headers.get("content-security-policy")))

    expect(policies[0]).not.toBe(policies[1])
  })

  it("is the same for a Household that was deleted and one that never was", async () => {
    const { secret, cookie } = await createHousehold()

    await call("deleteHousehold", { secret, currentPin: PIN, confirmation: "DELETE" }, { cookie })

    const [deleted, unknown] = await Promise.all([open(`/households/${secret}`), open("/households/never-there")])

    expect([deleted.status, unknown.status]).toEqual([404, 404])
    expect(await deleted.text()).toBe(await unknown.text())
  })
})
