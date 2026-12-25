import type { Episode } from "~/domain/content"

/**
 * Stands in for the services the app asks over the internet: Cinemeta, TorBox and the two torrent
 * indexes. It keeps the state a test sets up, answers as the real ones do, and records every request.
 */

export interface FakeTitle {
  readonly type: "series" | "movie"
  readonly name: string
  readonly releaseInfo?: string
  readonly runtime?: string
  readonly videos?: ReadonlyArray<Pick<Episode, "id" | "season" | "episode" | "title" | "released">>
}

export interface FakeSource {
  readonly hash: string
  readonly title: string
  /** The programme Zilean lists it under. */
  readonly imdbId: string
  readonly seasons?: ReadonlyArray<number>
  readonly episodes?: ReadonlyArray<number>
  /** Empty while a torrent has not said what it holds. */
  files: ReadonlyArray<{ readonly id: number; readonly name: string; readonly size: number }>
  /** Whether TorBox already has it. */
  isCached: boolean
  /** How a download that is not cached is going. */
  state?: string
  progress?: number
  speed?: number
}

/** A torrent Knaben finds by its name. It is in TorBox only when it is also a source. */
export interface FakeHit {
  readonly title: string
  readonly hash: string
  readonly seeders?: number
}

export interface FakeTorrent {
  readonly id: number
  readonly source: FakeSource
  readonly createdAt: string
}

type Intercepted = number | "silent" | Response | undefined

export type Service = "cinemeta" | "torbox" | "zilean" | "knaben"

const SERVICES: ReadonlyArray<readonly [string, Service]> = [
  ["v3-cinemeta.strem.io", "cinemeta"],
  ["api.torbox.app", "torbox"],
  ["zileanfortheweebs.midnightignite.me", "zilean"],
  ["api.knaben.org", "knaben"],
]

export const DOWNLOAD_HOST = "download.torbox.test"

export class Outside {
  readonly titles = new Map<string, FakeTitle>()
  readonly sources: Array<FakeSource> = []
  /** What is in the TorBox account. */
  readonly torrents: Array<FakeTorrent> = []
  readonly requests: Array<{ readonly service: Service; readonly method: string; readonly path: string }> = []
  /** Answers a whole service with this status instead, or never answers. */
  readonly broken = new Map<Service, number | "silent">()
  readonly rejectedTokens = new Set<string>()
  readonly hits: Array<FakeHit> = []
  /** The names Knaben was asked for. */
  readonly searches: Array<string> = []
  /** Every request to add a torrent, whether or not TorBox took it. */
  readonly adds: Array<{ readonly hash: string; readonly onlyIfCached: boolean }> = []
  /** Sees each request first, and can answer it in place of the service: a status, any response, or never. */
  intercept: ((service: Service, path: string) => Intercepted | Promise<Intercepted>) | null = null
  private nextId = 100

  constructor(private readonly now: () => number) {}

  /** The paths a service was asked for. */
  asked(service: Service, path = ""): ReadonlyArray<string> {
    return this.requests.filter((request) => request.service === service && request.path.includes(path)).map((request) => request.path)
  }

  addTorrent(source: FakeSource, addedAt = this.now()): FakeTorrent {
    const torrent = { id: this.nextId++, source, createdAt: new Date(addedAt).toISOString() }

    this.torrents.push(torrent)

    return torrent
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const service = SERVICES.find(([host]) => host === url.hostname)?.[1]

    if (!service) throw new Error(`Nothing should ask ${url.origin}`)

    this.requests.push({ service, method: request.method, path: `${url.pathname}${url.search}` })

    const broken = (await this.intercept?.(service, `${url.pathname}${url.search}`)) ?? this.broken.get(service)

    if (broken instanceof Response) return broken

    if (broken === "silent") {
      return new Promise((_, reject) => request.signal.addEventListener("abort", () => reject(new Error("Given up"))))
    }

    if (broken !== undefined) return Response.json({ success: false, detail: "Broken by the test" }, { status: broken })

    if (service === "cinemeta") return this.cinemeta(url)

    if (service === "zilean") return this.zilean(url)

    return service === "knaben" ? this.knaben(request) : this.torbox(url, request)
  }

  private async knaben(request: Request): Promise<Response> {
    const { query } = await request.json<{ query: string }>()

    this.searches.push(query)

    return Response.json({ hits: this.hits })
  }

  private cinemeta(url: URL): Response {
    const [, resource, type, last = ""] = url.pathname.split("/")

    // Nearly every real show has an episode without a date.
    const meta = (id: string, title: FakeTitle) => ({
      id,
      ...title,
      ...(title.videos && { videos: [...title.videos, { id: `${id}:0:1`, season: 0, episode: 1, name: "Undated", released: null }] }),
    })

    if (resource === "meta") {
      const id = last.replace(/\.json$/, "")
      const title = this.titles.get(id)

      return Response.json(title && title.type === type ? { meta: meta(id, title) } : {})
    }

    return Response.json({ metas: [...this.titles].flatMap(([id, title]) => (title.type === type ? [meta(id, title)] : [])) })
  }

  private zilean(url: URL): Response {
    const found = this.sources.filter((source) => source.imdbId === url.searchParams.get("ImdbId"))

    return Response.json(
      found.map(({ title, hash, seasons, episodes }) => ({
        raw_title: title,
        info_hash: hash,
        resolution: "1080p",
        seasons: seasons && [...seasons, null],
        episodes: episodes && [...episodes, null],
      })),
    )
  }

  private async torbox(url: URL, request: Request): Promise<Response> {
    const token = request.headers.get("authorization")?.replace("Bearer ", "") ?? ""
    const path = url.pathname.replace("/v1/api", "")
    const refuse = (status: number, error: string) => Response.json({ success: false, error, detail: error }, { status })

    if (this.rejectedTokens.has(token)) return refuse(403, "BAD_TOKEN")

    if (path === "/user/me") return Response.json({ success: true, data: {} })

    if (path === "/torrents/checkcached") {
      const asked = url.searchParams.get("hash")?.split(",") ?? []

      return Response.json({ success: true, data: this.sources.flatMap(({ hash, isCached }) => (isCached && asked.includes(hash) ? [{ hash }] : [])) })
    }

    if (path === "/torrents/createtorrent") {
      const form = await request.formData()
      const magnet = String(form.get("magnet"))
      const source = this.sources.find(({ hash }) => magnet.includes(hash))

      this.adds.push({ hash: /btih:(\w+)/.exec(magnet)?.[1] ?? "", onlyIfCached: form.get("add_only_if_cached") === "true" })

      if (!source) return refuse(400, "INVALID_MAGNET")

      if (form.get("add_only_if_cached") === "true" && !source.isCached) return refuse(400, "NOT_CACHED")

      const torrent = this.torrents.find((each) => each.source === source) ?? this.addTorrent(source)

      return Response.json({ success: true, data: { torrent_id: torrent.id } })
    }

    if (path === "/torrents/controltorrent") {
      const { torrent_id: id } = await request.json<{ torrent_id: number }>()
      const index = this.torrents.findIndex((torrent) => torrent.id === id)

      if (index === -1) return refuse(404, "ITEM_NOT_FOUND")

      this.torrents.splice(index, 1)

      return Response.json({ success: true, data: null })
    }

    const torrent = this.torrents.find(({ id }) => id === Number(url.searchParams.get("id") ?? url.searchParams.get("torrent_id")))

    if (!torrent) return refuse(404, "ITEM_NOT_FOUND")

    if (path === "/torrents/requestdl") {
      return Response.json({ success: true, data: `https://${DOWNLOAD_HOST}/${torrent.source.hash}/${url.searchParams.get("file_id")}` })
    }

    const { files, isCached, state = "downloading", progress = 0, speed = 0 } = torrent.source

    return Response.json({
      success: true,
      data: {
        id: torrent.id,
        download_state: isCached ? "cached" : state,
        files: files.length > 0 ? [...files, { id: null, name: null }] : files,
        progress: isCached ? 1 : progress,
        download_speed: speed,
        download_present: isCached,
        created_at: torrent.createdAt,
      },
    })
  }
}
