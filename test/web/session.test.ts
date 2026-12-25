import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it } from "vitest"
import { closeSession, endSessions, type Session, openSession, sessionAfter, sessionKey } from "~/lib/session"

const OPEN: Session = { state: "open", endsAt: 1000 }

const sessionOf = (client: QueryClient, secret: string) => client.getQueryData<Session>(sessionKey(secret))

describe("sessionAfter", () => {
  it("is open for as long as the server says", () => {
    expect(sessionAfter(undefined, 1000)).toEqual(OPEN)
    expect(sessionAfter({ state: "ended" }, 1000)).toEqual(OPEN)
  })

  it("tells a session that ended from one that never was", () => {
    expect(sessionAfter(undefined, null)).toEqual({ state: "locked" })
    expect(sessionAfter({ state: "locked" }, null)).toEqual({ state: "locked" })
    expect(sessionAfter(OPEN, null)).toEqual({ state: "ended" })
    expect(sessionAfter({ state: "ended" }, null)).toEqual({ state: "ended" })
  })
})

describe("the sessions on a page", () => {
  it("end when a call is refused, but a deleted Household stays deleted", () => {
    const client = new QueryClient()

    client.setQueryData(sessionKey("one"), OPEN)
    client.setQueryData<Session>(sessionKey("two"), { state: "deleted" })
    endSessions(client)

    expect(sessionOf(client, "one")).toEqual({ state: "ended" })
    expect(sessionOf(client, "two")).toEqual({ state: "deleted" })
  })

  it("take what was loaded with them when they are closed", async () => {
    const client = new QueryClient()

    client.setQueryData(sessionKey("one"), OPEN)
    client.setQueryData(["household", "one", "library"], ["a programme"])
    await closeSession(client, "one", "locked")

    expect(sessionOf(client, "one")).toEqual({ state: "locked" })
    expect(client.getQueryData(["household", "one", "library"])).toBeUndefined()
  })

  it("stay open when a check from before the PIN was given answers late", async () => {
    const client = new QueryClient()
    let answer = (_session: Session) => {}

    const check = client
      .fetchQuery<Session>({ queryKey: sessionKey("one"), queryFn: () => new Promise((resolve) => (answer = resolve)) })
      .catch(() => null)

    await openSession(client, "one", 1000)
    answer({ state: "locked" })
    await check

    expect(sessionOf(client, "one")).toEqual(OPEN)
  })
})
