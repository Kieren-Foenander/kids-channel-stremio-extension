/** Checks on what a Parent typed, made before the server is asked. src/domain/calls.ts has the server's own. */

export const PIN_LENGTH = 6

export const isPin = (value: string) => /^\d{6}$/.test(value)

export const CHANNEL_NAME_LENGTH = 40

export const isChannelName = (value: string) => value.trim() !== "" && value.trim().length <= CHANNEL_NAME_LENGTH

export const QUERY_LENGTHS = { least: 2, most: 100 } as const

export const isQuery = (value: string) => value.trim().length >= QUERY_LENGTHS.least && value.trim().length <= QUERY_LENGTHS.most

export const pinChangeProblems = ({ currentPin, newPin }: { readonly currentPin: string; readonly newPin: string }) => {
  const problem = isPin(newPin) ? "Choose a new PIN that differs from the current PIN." : "Enter a new six-digit PIN."

  return {
    currentPin: isPin(currentPin) ? "" : "Enter your current six-digit PIN.",
    newPin: isPin(newPin) && newPin !== currentPin ? "" : problem,
  }
}

export const deletionProblems = ({ currentPin, confirmation }: { readonly currentPin: string; readonly confirmation: string }) => ({
  currentPin: isPin(currentPin) ? "" : "Enter your current six-digit PIN.",
  confirmation: confirmation === "DELETE" ? "" : "Type DELETE exactly to confirm permanent deletion.",
})

export const tokenProblem = (token: string) => {
  if (token.trim() === "") return "Enter your TorBox API token."

  return token.trim().length > 512 ? "The TorBox API token is too long." : ""
}
