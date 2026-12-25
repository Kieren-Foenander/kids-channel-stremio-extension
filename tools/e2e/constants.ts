/** What the browser tests, the server they run against and its stand-ins agree on. */

export const E2E_PORT = 4184

/** Where serve.ts says the app is ready: once it has rendered a page, which can take a while the first time. */
export const E2E_READY_PORT = 4185

/** Where stub.ts stands in for Cinemeta, TorBox and the torrent indexes. */
export const E2E_STUB_PORT = 4186

/** The one token the stand-in for TorBox accepts. */
export const E2E_TORBOX_TOKEN = "e2e-torbox-token"

/** What Cinemeta has, as far as the tests go. The show has two seasons of two episodes. */
export const E2E_SHOW = { imdbId: "tt9000001", title: "Puddle Lane" } as const

export const E2E_MOVIES = [
  { imdbId: "tt9000002", title: "Puddle Lane at Sea" },
  { imdbId: "tt9000003", title: "Puddle Lane on Ice" },
] as const
