import { createServer } from "node:http"
import { E2E_MOVIES, E2E_SHOW, E2E_STUB_PORT, E2E_TORBOX_TOKEN } from "./constants"

/**
 * Stands in for the services the app asks: Cinemeta, TorBox and the torrent indexes, all at one address
 * (STUB_ORIGIN in alchemy.run.ts). It answers only what the browser tests reach, and 404 for the rest.
 */

const show = {
  id: E2E_SHOW.imdbId,
  name: E2E_SHOW.title,
  description: "Two friends and a lot of rain.",
  releaseInfo: "2020-2021",
  genres: ["Animation", "Family"],
  imdbRating: "8.1",
}

const episode = (season: number, number: number) => ({
  id: `${E2E_SHOW.imdbId}:${season}:${number}`,
  season,
  episode: number,
  name: `Season ${season}, part ${number}`,
  released: `${2019 + season}-01-0${number}T00:00:00.000Z`,
})

const movies = E2E_MOVIES.map(({ imdbId, title }) => ({
  id: imdbId,
  name: title,
  description: "The one with the boat.",
  releaseInfo: "2022",
  genres: ["Animation"],
  runtime: "80 min",
}))

const answerTo = (path: string, authorization: string | undefined) => {
  if (path.startsWith("/catalog/series/")) return { status: 200, body: { metas: [show] } }

  if (path.startsWith("/catalog/movie/")) return { status: 200, body: { metas: movies } }

  if (path === `/meta/series/${show.id}.json`) {
    return { status: 200, body: { meta: { ...show, videos: [episode(1, 1), episode(1, 2), episode(2, 1), episode(2, 2), { ...episode(0, 1), released: null }] } } }
  }

  const movie = movies.find(({ id }) => path === `/meta/movie/${id}.json`)

  if (movie) return { status: 200, body: { meta: movie } }

  if (path === "/user/me") {
    return authorization === `Bearer ${E2E_TORBOX_TOKEN}`
      ? { status: 200, body: { success: true, data: {} } }
      : { status: 401, body: { success: false, error: "BAD_TOKEN", detail: "The token is not valid." } }
  }

  // The torrent indexes, which have nothing.
  if (path === "/dmm/filtered") return { status: 200, body: [] }

  if (path === "/v1") return { status: 200, body: { hits: [] } }

  return { status: 404, body: { success: false, detail: "The stand-in has no answer for this." } }
}

export const startStub = () =>
  createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", `http://localhost:${E2E_STUB_PORT}`)
    const { status, body } = answerTo(pathname, request.headers.authorization)

    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))
  }).listen(E2E_STUB_PORT, "127.0.0.1")
