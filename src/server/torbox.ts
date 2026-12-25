import { Data, Effect, Option, Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { TorrentFile } from "~/domain/releases"
import { Amount, listOf, orNull, present, Text } from "./lenient"
import { Settings } from "./services"

/** The TorBox API: https://api-docs.torbox.app. It downloads torrents and serves their files over HTTPS. */

export class TorBoxError extends Data.TaggedError("TorBoxError")<{
  /** Null when TorBox gave no answer in time. */
  readonly status: number | null
  readonly code: string | null
  readonly detail: string
}> {
  override get message() {
    return `TorBox: ${this.detail}`
  }

  /** The account itself is refused or full, so every other request would fail too. */
  get isAboutAccount(): boolean {
    return this.status === 401 || this.status === 403 || this.status === 429 || this.code === "DOWNLOAD_QUEUED"
  }

  /** What was asked for is not there or not acceptable. Asking again gives the same answer. */
  get isRefusal(): boolean {
    return !this.isAboutAccount && this.status !== null && this.status >= 400 && this.status < 500
  }

  /** Asking again may work. */
  get isPassing(): boolean {
    return this.status === null || this.status >= 500
  }

  get isGone(): boolean {
    return this.status === 404 || this.code === "DOWNLOAD_NOT_FOUND" || this.code === "ITEM_NOT_FOUND"
  }
}

export interface Torrent {
  readonly state: string
  readonly files: ReadonlyArray<TorrentFile>
  readonly progress: number
  readonly speed: number
  readonly isReady: boolean
  /** It will never finish. */
  readonly hasFailed: boolean
  /** When it was added to the account, if TorBox says. */
  readonly addedAt: number | null
}

const REQUEST_LIMIT_MS = 10_000

const Envelope = Schema.Struct({
  success: orNull(Schema.Boolean),
  error: orNull(Text),
  detail: orNull(Text),
  data: Schema.optionalKey(Schema.Unknown),
})

const Id = Schema.Union([Schema.Int, Schema.String.check(Schema.isPattern(/^\d+$/))])

const Created = Schema.Struct({ torrent_id: Id })

const Queued = Schema.Struct({ queued_id: Id })

const File = Schema.Struct({ id: Schema.Int, name: orNull(Text), short_name: orNull(Text), size: orNull(Amount) })

const Listed = Schema.Struct({
  id: Id,
  download_state: orNull(Text),
  files: orNull(listOf(File)),
  progress: orNull(Amount),
  download_speed: orNull(Amount),
  download_present: orNull(Schema.Boolean),
  download_finished: orNull(Schema.Boolean),
  created_at: orNull(Text),
})

/** TorBox answers one torrent when asked for one, and has answered a list of one. */
const One = Schema.Union([Listed, Schema.Tuple([Listed])])

const HttpsAddress = Schema.String.check(Schema.isPattern(/^https:\/\/[^/]/i), Schema.makeFilter((address) => URL.canParse(address)))

const CachedHashes = Schema.Array(Schema.Struct({ hash: Schema.String }))

const unexpected = (what: string) => new TorBoxError({ status: 502, code: "INVALID_RESPONSE", detail: `answered without ${what}` })

const send = (token: Redacted.Redacted, request: HttpClientRequest.HttpClientRequest, limitMs = REQUEST_LIMIT_MS) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    const response = yield* client.execute(HttpClientRequest.bearerToken(request, token))
    const body = yield* Effect.option(response.json)
    const envelope = Option.flatMap(body, Schema.decodeUnknownOption(Envelope))
    const { success, error, detail, data } = Option.getOrElse(envelope, () => ({ success: null, error: null, detail: null, data: undefined }))

    if (response.status >= 400 || success === false) {
      return yield* new TorBoxError({
        status: response.status,
        code: error,
        detail: detail ?? error ?? `HTTP ${response.status}`,
      })
    }

    return data
  }).pipe(
    Effect.timeout(Math.max(1, Math.min(limitMs, REQUEST_LIMIT_MS))),
    // The request is left out: its address can hold the token.
    Effect.catchTags({
      TimeoutError: () => Effect.fail(new TorBoxError({ status: null, code: null, detail: "no answer in time" })),
      HttpClientError: () => Effect.fail(new TorBoxError({ status: null, code: null, detail: "could not be reached" })),
    }),
  )

/** Sends the request and reads its data, which is to hold `what`. */
const ask = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  what: string,
  ...request: Parameters<typeof send>
): Effect.Effect<S["Type"], TorBoxError, HttpClient.HttpClient> =>
  Effect.flatMap(send(...request), (data) => Effect.mapError(Schema.decodeUnknownEffect(schema)(data), () => unexpected(what)))

const at = (path: string, query: Readonly<Record<string, string>> = {}) =>
  Effect.map(Settings, ({ origins }) => `${origins.torbox}${path}${Object.keys(query).length > 0 ? `?${new URLSearchParams(query)}` : ""}`)

/** Whether TorBox accepts the token. Fails when it cannot say. */
export const accepts = (token: Redacted.Redacted) =>
  Effect.gen(function* () {
    yield* send(token, HttpClientRequest.get(yield* at("/user/me")))

    return true
  }).pipe(Effect.catchIf((error) => error.status === 401 || error.status === 403, () => Effect.succeed(false)))

/**
 * Adds a torrent to the account and answers its id. With `onlyIfCached`, TorBox refuses one it would
 * have to download. This is never cut short: a request given up on may still add a torrent, which
 * nothing would then clean up.
 */
export const add = (token: Redacted.Redacted, magnet: string, { onlyIfCached }: { readonly onlyIfCached: boolean }) =>
  Effect.gen(function* () {
    const request = HttpClientRequest.post(yield* at("/torrents/createtorrent")).pipe(
      HttpClientRequest.bodyFormDataRecord({
        magnet,
        seed: "3",
        allow_zip: "false",
        as_queued: "false",
        add_only_if_cached: String(onlyIfCached),
      }),
    )

    const added = yield* ask(Schema.Union([Created, Queued]), "a torrent id", token, request)

    return "torrent_id" in added
      ? String(added.torrent_id)
      : yield* new TorBoxError({ status: 409, code: "DOWNLOAD_QUEUED", detail: "every download slot is in use" })
  })

/** Which of these torrents TorBox already has, so they can play at once. */
export const cached = (token: Redacted.Redacted, hashes: ReadonlyArray<string>, limitMs?: number) =>
  Effect.gen(function* () {
    const url = yield* at("/torrents/checkcached", { hash: hashes.join(","), format: "list", list_files: "false" })
    const found = yield* ask(CachedHashes, "a list of torrents", token, HttpClientRequest.get(url), limitMs)

    return new Set(found.map(({ hash }) => hash.toLowerCase()))
  })

const fileFrom = ({ id, name, short_name: shortName, size }: typeof File.Type): ReadonlyArray<TorrentFile> => {
  const path = name ?? shortName

  return path === null ? [] : [{ id, path, bytes: size ?? 0 }]
}

export const torrent = (token: Redacted.Redacted, id: string, limitMs?: number) =>
  Effect.gen(function* () {
    const url = yield* at("/torrents/mylist", { id, bypass_cache: "true" })
    const found = yield* ask(One, "the torrent", token, HttpClientRequest.get(url), limitMs)
    const listed = "id" in found ? found : found[0]
    const state = listed.download_state?.toLowerCase() ?? "unknown"
    const addedAt = Date.parse(listed.created_at ?? "")

    return {
      state,
      files: present(listed.files).flatMap(fileFrom),
      progress: listed.progress ?? 0,
      speed: listed.download_speed ?? 0,
      isReady: listed.download_present === true || listed.download_finished === true || state === "cached",
      hasFailed: state.includes("error") || state.includes("missing") || state === "stalled (no seeds)",
      addedAt: Number.isNaN(addedAt) ? null : addedAt,
    } satisfies Torrent
  })

export const remove = (token: Redacted.Redacted, id: string) =>
  Effect.gen(function* () {
    const request = HttpClientRequest.post(yield* at("/torrents/controltorrent")).pipe(
      HttpClientRequest.bodyJsonUnsafe({ operation: "delete", torrent_id: Number(id) }),
    )

    yield* send(token, request)
  }).pipe(Effect.catchIf((error) => error.isGone, () => Effect.void))

/** A short-lived HTTPS address the player can fetch the file from. */
export const link = (
  token: Redacted.Redacted,
  file: { readonly torrentId: string; readonly fileId: number },
  { viewerAddress, limitMs }: { readonly viewerAddress: string | null; readonly limitMs?: number },
) =>
  Effect.gen(function* () {
    const query = { token: Redacted.value(token), torrent_id: file.torrentId, file_id: String(file.fileId), redirect: "false" }
    // The viewer's address lets TorBox choose a server near them.
    const url = yield* at("/torrents/requestdl", viewerAddress ? { ...query, user_ip: viewerAddress } : query)

    return yield* ask(HttpsAddress, "a download link", token, HttpClientRequest.get(url), limitMs)
  })
