import { describe, expect, it } from "vitest"
import { deletionProblems, isChannelName, isPin, isQuery, pinChangeProblems, tokenProblem } from "~/lib/checks"

describe("what a Parent types", () => {
  it("is a PIN when it is six digits", () => {
    expect(["246810", "24681", "2468101", "24681a", " 246810"].map(isPin)).toEqual([true, false, false, false, false])
  })

  it("is a Channel name with 1 to 40 characters, and a search with 2 to 100", () => {
    expect(["A", "a".repeat(40), "  ", "a".repeat(41)].map(isChannelName)).toEqual([true, true, false, false])
    expect(["ab", "a".repeat(100), " a ", "a".repeat(101)].map(isQuery)).toEqual([true, true, false, false])
  })

  it("changes the PIN only to another one", () => {
    expect(pinChangeProblems({ currentPin: "111111", newPin: "222222" })).toEqual({ currentPin: "", newPin: "" })
    expect(pinChangeProblems({ currentPin: "1", newPin: "2" })).toEqual({
      currentPin: "Enter your current six-digit PIN.",
      newPin: "Enter a new six-digit PIN.",
    })
    expect(pinChangeProblems({ currentPin: "111111", newPin: "111111" }).newPin).toBe("Choose a new PIN that differs from the current PIN.")
  })

  it("deletes the Household only with the PIN and the word DELETE", () => {
    expect(deletionProblems({ currentPin: "111111", confirmation: "DELETE" })).toEqual({ currentPin: "", confirmation: "" })
    expect(deletionProblems({ currentPin: "111111", confirmation: "delete" }).confirmation).not.toBe("")
  })

  it("is a TorBox token unless it is empty or too long", () => {
    expect(tokenProblem("a token")).toBe("")
    expect(tokenProblem(" ")).toBe("Enter your TorBox API token.")
    expect(tokenProblem("a".repeat(513))).toBe("The TorBox API token is too long.")
  })
})
