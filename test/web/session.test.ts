import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it } from "vitest"
import { closeSession, endSessions, type Session, sessionAfter, sessionKey, setSession } from "~/lib/session"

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

    setSession(client, "one", OPEN)
    setSession(client, "two", { state: "deleted" })
    endSessions(client)

    expect(sessionOf(client, "one")).toEqual({ state: "ended" })
    expect(sessionOf(client, "two")).toEqual({ state: "deleted" })
  })

  it("take what was loaded with them when they are closed", async () => {
    const client = new QueryClient()

    setSession(client, "one", OPEN)
    client.setQueryData(["household", "one", "library"], ["a programme"])
    await closeSession(client, "one", "locked")

    expect(sessionOf(client, "one")).toEqual({ state: "locked" })
    expect(client.getQueryData(["household", "one", "library"])).toBeUndefined()
  })
})
