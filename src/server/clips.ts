import { Effect } from "effect"
import { Clips } from "./services"

/** The two short clips the app plays itself, from public/clips. */

export type Clip = "movie-sign-off" | "programme-unavailable"

/** The bytes a Range header asks for, last one included. Null when there are none. */
export const rangeOf = (header: string, size: number): { readonly start: number; readonly end: number } | null => {
  const [, from = "", to = ""] = /^bytes=(\d*)-(\d*)$/.exec(header) ?? []

  if (from === "" && to === "") return null

  const start = from === "" ? Math.max(0, size - Number(to)) : Number(from)
  const end = from === "" || to === "" ? size - 1 : Math.min(Number(to), size - 1)

  return start <= end && start < size ? { start, end } : null
}

/**
 * Serves a clip, or the part of it a player asks for. The ranges are cut here because the static
 * assets are not certain to answer them, and some TV players only play what they can seek in.
 */
export const serve = (clip: Clip, request: Request, { isKept }: { readonly isKept: boolean }) =>
  Effect.gen(function* () {
    const { read } = yield* Clips
    const body = yield* read(`/clips/${clip}.mp4`)

    const headers = new Headers({
      "accept-ranges": "bytes",
      "access-control-allow-origin": "*",
      "cache-control": isKept ? "public, max-age=86400" : "no-store",
      "content-disposition": `inline; filename="kids-channels-${clip}.mp4"`,
      "content-type": "video/mp4",
    })

    const asked = request.headers.get("range")
    const range = asked === null ? { start: 0, end: body.byteLength - 1 } : rangeOf(asked, body.byteLength)

    if (!range) {
      headers.set("content-range", `bytes */${body.byteLength}`)

      return new Response(null, { status: 416, headers })
    }

    if (asked !== null) headers.set("content-range", `bytes ${range.start}-${range.end}/${body.byteLength}`)

    headers.set("content-length", String(range.end - range.start + 1))

    return new Response(request.method === "HEAD" ? null : body.slice(range.start, range.end + 1), {
      status: asked === null ? 200 : 206,
      headers,
    })
  })
