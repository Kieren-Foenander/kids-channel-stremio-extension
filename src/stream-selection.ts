import { deleteUnreferencedStreamTorrent } from "./stream-cleanup";
import {
  cachedTorBoxHashes,
  createTorBoxTorrent,
  getTorBoxTorrent,
  TorBoxRequestError,
  torBoxTorrentIsTerminal,
  type TorBoxEnv,
  type TorBoxFile,
  type TorBoxTorrent,
} from "./torbox";

const ZILEAN_ORIGIN = "https://zileanfortheweebs.midnightignite.me";
const KNABEN_ORIGIN = "https://api.knaben.org";
const REQUEST_TIMEOUT_MS = 10_000;
const CACHE_CHECK_TIMEOUT_MS = 5_000;
const POLL_INTERVAL_MS = 250;
const MAX_CACHE_CHECKS = 10;
const SELECTION_TTL_MS = 24 * 60 * 60 * 1000;
const DOWNLOAD_STALL_TIMEOUT_MS = 5 * 60 * 1000;
const CANDIDATE_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;
const METADATA_TIMEOUT_MS = 15 * 60 * 1000;
// Only valid with download_pending = 1. Never a playable TorBox file identifier.
const UNMATCHED_FILE_ID = -1;

export type StreamContentType = "series" | "movie";

export interface StreamSelectionEnv extends TorBoxEnv {
  ZILEAN_ORIGIN?: string;
  KNABEN_ORIGIN?: string;
}

export interface StreamSelectionOptions {
  maxCacheChecks?: number;
  cacheCheckTimeoutMs?: number;
  onOutcome?: (outcome: StreamSelectionOutcome) => void;
  programme?: StreamSelectionProgramme;
  /** Epoch milliseconds after which no further discovery or candidate inspection starts.
   * Playback sets this so a slow provider cannot hold Stremio's request open. */
  deadline?: number;
}

export interface StreamDiscoveryDiagnostics {
  failedSearches: string[];
  cacheLookup: "available" | "unavailable";
  cachedCandidates: number;
  cacheChecks: number;
  rejections: Record<string, number>;
}

export type StreamSelectionOutcome = (
  | { status: "ready"; candidateCount: number }
  | { status: "downloading"; candidateCount: number }
  | { status: "waiting_metadata"; candidateCount: number }
  | { status: "no_candidates"; candidateCount: 0 }
  | { status: "candidates_exhausted"; candidateCount: number }
  | { status: "candidate_rejected"; candidateCount: number; reason: string }
  | { status: "temporarily_unavailable"; candidateCount: number }
  | { status: "deadline_reached"; candidateCount: number }
) & { diagnostics?: StreamDiscoveryDiagnostics };

export interface StreamSelection {
  householdId: string;
  programmeId: string;
  contentType: StreamContentType;
  videoId: string;
  torrentId: string;
  infoHash: string;
  fileId: number;
  filename: string;
  quality: string;
  seeders: number;
  selectedAt: string;
  staleAt: string;
}

export interface DiscoveryCandidate {
  infoHash: string;
  magnet: string;
  title: string;
  quality: string;
  seeders: number;
  providerRank?: number;
}

export interface StreamSelectionProgramme {
  programmeId: string;
  imdbId: string;
  title: string;
  year?: number;
  season?: number;
  episode?: number;
}

type TorrentFile = TorBoxFile;
type TorrentInfo = TorBoxTorrent;

interface ZileanResult {
  raw_title?: unknown;
  info_hash?: unknown;
  resolution?: unknown;
  seasons?: unknown;
  episodes?: unknown;
}

interface KnabenHit {
  title?: unknown;
  hash?: unknown;
  magnetUrl?: unknown;
  seeders?: unknown;
}

interface StoredSelection {
  household_id: string;
  programme_id: string;
  content_type: StreamContentType;
  video_id: string;
  torrent_id: string;
  info_hash: string;
  file_id: number;
  filename: string;
  quality: string;
  seeders: number;
  selected_at: string;
  stale_at: string;
  download_pending: number;
  last_progress: number;
  last_progress_at: string | null;
}

interface StoredSelectionState {
  selection: StreamSelection;
  downloadPending: boolean;
}

function pendingOutcome(state: StoredSelectionState): "ready" | "downloading" | "waiting_metadata" {
  return !state.downloadPending ? "ready"
    : state.selection.fileId === UNMATCHED_FILE_ID ? "waiting_metadata" : "downloading";
}

function storedSelection(row: StoredSelection): StreamSelection {
  return {
    householdId: row.household_id,
    programmeId: row.programme_id,
    contentType: row.content_type,
    videoId: row.video_id,
    torrentId: row.torrent_id,
    infoHash: row.info_hash,
    fileId: row.file_id,
    filename: row.filename,
    quality: row.quality,
    seeders: row.seeders,
    selectedAt: row.selected_at,
    staleAt: row.stale_at,
  };
}

/** Return only a completed, unexpired selection already prepared in D1.
 * Compatibility stream lookups are speculative in Stremio desktop, so they
 * must not contact providers, create torrents, or mutate Channel state. */
export async function preparedStreamSelection(
  db: D1Database,
  householdId: string,
  contentType: StreamContentType,
  videoId: string,
  now = new Date(),
): Promise<StreamSelection | null> {
  const row = await db.prepare(`SELECT * FROM stream_selections
    WHERE household_id = ? AND content_type = ? AND video_id = ?
      AND download_pending = 0 AND file_id >= 0 AND stale_at > ?`)
    .bind(householdId, contentType, videoId, now.toISOString())
    .first<StoredSelection>();
  return row ? storedSelection(row) : null;
}

function releaseYear(value: string | null): number | undefined {
  const match = value?.match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : undefined;
}

async function canonicalProgramme(
  db: D1Database,
  householdId: string,
  contentType: StreamContentType,
  videoId: string,
): Promise<StreamSelectionProgramme | null> {
  if (contentType === "movie") {
    const row = await db.prepare(`SELECT id, imdb_id, title, release_info
      FROM approved_programmes
      WHERE household_id = ? AND content_type = 'movie' AND imdb_id = ?`)
      .bind(householdId, videoId)
      .first<{ id: string; imdb_id: string; title: string; release_info: string | null }>();
    return row ? {
      programmeId: row.id,
      imdbId: row.imdb_id,
      title: row.title,
      year: releaseYear(row.release_info),
    } : null;
  }

  const row = await db.prepare(`SELECT p.id, p.imdb_id, canonical.title, canonical.release_info,
      e.season, e.episode
    FROM canonical_show_episodes e
    JOIN approved_programmes p
      ON p.imdb_id = e.show_imdb_id AND p.household_id = ? AND p.content_type = 'show'
    JOIN canonical_shows canonical ON canonical.imdb_id = p.imdb_id
    WHERE e.video_id = ?`)
    .bind(householdId, videoId)
    .first<{
      id: string;
      imdb_id: string;
      title: string;
      release_info: string | null;
      season: number;
      episode: number;
    }>();
  return row ? {
    programmeId: row.id,
    imdbId: row.imdb_id,
    title: row.title,
    year: releaseYear(row.release_info),
    season: row.season,
    episode: row.episode,
  } : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function number(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function infoHash(value: unknown): string | null {
  const normalized = text(value)?.toLowerCase();
  return normalized && (/^[a-f0-9]{40}$/.test(normalized) || /^[a-z2-7]{32}$/.test(normalized))
    ? normalized
    : null;
}

function hashFromMagnet(value: string): string | null {
  try {
    const magnet = new URL(value);
    if (magnet.protocol !== "magnet:") return null;
    const exactTopic = magnet.searchParams.get("xt");
    return exactTopic?.toLowerCase().startsWith("urn:btih:")
      ? infoHash(exactTopic.slice("urn:btih:".length))
      : null;
  } catch {
    return null;
  }
}

function magnetFor(hash: string, title: string): string {
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`;
}

export function qualityFromRelease(title: string, supplied?: unknown): string {
  const suppliedQuality = text(supplied)?.toLowerCase();
  for (const value of [suppliedQuality, title.toLowerCase()]) {
    if (!value) continue;
    if (/\b(2160p|4k|uhd)\b/.test(value)) return "2160p";
    if (/\b1080[pi]\b/.test(value)) return "1080p";
    if (/\b720[pi]\b/.test(value)) return "720p";
    if (/\b(480[pi]|576[pi]|sd)\b/.test(value)) return "SD";
  }
  return "Unknown quality";
}

function episodePattern(season: number, episode: number): RegExp {
  const seasonValue = String(season);
  const episodeValue = String(episode);
  return new RegExp(
    `(?:^|[^a-z0-9])(?:s0*${seasonValue}[ ._-]*e0*${episodeValue}|0*${seasonValue}x0*${episodeValue})(?:[^0-9]|$)`,
    "i",
  );
}

export function releaseMatchesEpisode(title: string, season: number, episode: number): boolean {
  return episodePattern(season, episode).test(title);
}

function structuredEpisodeMatch(result: ZileanResult, season: number, episode: number): boolean {
  const seasons = Array.isArray(result.seasons) ? result.seasons.map(number) : [];
  const episodes = Array.isArray(result.episodes) ? result.episodes.map(number) : [];
  // Zilean represents season packs with the season populated and no individual episodes.
  // The torrent's file list remains the authoritative episode check before selection.
  return seasons.includes(season) && (episodes.length === 0 || episodes.includes(episode));
}

function zileanCandidates(value: unknown, programme: StreamSelectionProgramme): DiscoveryCandidate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, providerRank): DiscoveryCandidate[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const result = entry as ZileanResult;
    const hash = infoHash(result.info_hash);
    const title = text(result.raw_title);
    if (!hash || !title) return [];
    if (
      programme.season !== undefined
      && programme.episode !== undefined
      && !releaseMatchesEpisode(title, programme.season, programme.episode)
      && !structuredEpisodeMatch(result, programme.season, programme.episode)
    ) return [];
    return [{
      infoHash: hash,
      magnet: magnetFor(hash, title),
      title,
      quality: qualityFromRelease(title, result.resolution),
      seeders: 0,
      providerRank,
    }];
  });
}

function knabenCandidates(value: unknown, programme: StreamSelectionProgramme): DiscoveryCandidate[] {
  if (typeof value !== "object" || value === null || !("hits" in value) || !Array.isArray(value.hits)) return [];
  return value.hits.flatMap((entry, providerRank): DiscoveryCandidate[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const hit = entry as KnabenHit;
    const title = text(hit.title);
    const suppliedMagnet = text(hit.magnetUrl);
    const hash = infoHash(hit.hash) ?? (suppliedMagnet ? hashFromMagnet(suppliedMagnet) : null);
    if (!hash || !title) return [];
    const normalizedTitle = title.toLowerCase().replaceAll(/[^a-z0-9]+/g, " ").trim();
    const normalizedProgrammeTitle = programme.title.toLowerCase().replaceAll(/[^a-z0-9]+/g, " ").trim();
    if (programme.season !== undefined && programme.episode !== undefined) {
      // No-year releases are common. Accept an exact show title before the season
      // marker, but reject explicit conflicting years and similarly named shows.
      const releaseTitle = title.replace(/^(?:\[[^\]\r\n]+\][ ._-]*)+/, "");
      const marker = /(?:^|[^a-z0-9])(?:s\d+|\d{1,2}x\d{1,3}(?=[^a-z0-9]|$)|season[ ._-]*\d+)/i.exec(releaseTitle);
      if (!marker) return [];
      const prefix = releaseTitle.slice(0, marker.index).toLowerCase().replaceAll(/[^a-z0-9]+/g, " ").trim();
      const suffix = prefix.startsWith(normalizedProgrammeTitle) ? prefix.slice(normalizedProgrammeTitle.length).trim() : null;
      if (suffix === null || (suffix !== "" && (
        !/^(19|20)\d{2}$/.test(suffix)
        || (programme.year !== undefined && suffix !== String(programme.year))
      ))) return [];
      const seasonPack = new RegExp(`(?:^|[^a-z0-9])(?:s0*${programme.season}|season[ ._-]*0*${programme.season})(?:[^a-z0-9]|$)`, "i").test(releaseTitle)
        && !/(?:^|[^a-z0-9])(?:s\d+[ ._-]*e\d+|\d{1,2}x\d{1,3})(?:[^a-z0-9]|$)|\bepisodes?\b/i.test(releaseTitle);
      if (!releaseMatchesEpisode(releaseTitle, programme.season, programme.episode) && !seasonPack) return [];
    } else {
      if (!normalizedTitle.includes(normalizedProgrammeTitle)) return [];
      if (programme.year !== undefined && !new RegExp(`(?:^|\\D)${programme.year}(?:\\D|$)`).test(title)) return [];
    }
    return [{
      infoHash: hash,
      magnet: suppliedMagnet ?? magnetFor(hash, title),
      title,
      quality: qualityFromRelease(title),
      seeders: number(hit.seeders),
      providerRank,
    }];
  });
}

function qualityPriority(quality: string): number {
  if (quality === "1080p") return 4;
  if (quality === "2160p") return 3;
  if (quality === "720p") return 2;
  if (quality === "SD") return 1;
  return 0;
}

export function rankCandidates(candidates: DiscoveryCandidate[]): DiscoveryCandidate[] {
  const deduplicated = new Map<string, DiscoveryCandidate>();
  for (const candidate of candidates) {
    const existing = deduplicated.get(candidate.infoHash);
    if (!existing) {
      deduplicated.set(candidate.infoHash, candidate);
      continue;
    }
    deduplicated.set(candidate.infoHash, {
      ...existing,
      magnet: existing.magnet.length >= candidate.magnet.length ? existing.magnet : candidate.magnet,
      title: existing.title.length >= candidate.title.length ? existing.title : candidate.title,
      quality: qualityPriority(existing.quality) >= qualityPriority(candidate.quality)
        ? existing.quality
        : candidate.quality,
      seeders: Math.max(existing.seeders, candidate.seeders),
      providerRank: Math.min(existing.providerRank ?? Number.MAX_SAFE_INTEGER, candidate.providerRank ?? Number.MAX_SAFE_INTEGER),
    });
  }
  return [...deduplicated.values()].sort((left, right) =>
    qualityPriority(right.quality) - qualityPriority(left.quality)
    || right.seeders - left.seeders
    || (left.providerRank ?? Number.MAX_SAFE_INTEGER) - (right.providerRank ?? Number.MAX_SAFE_INTEGER)
    || left.title.localeCompare(right.title)
    || left.infoHash.localeCompare(right.infoHash));
}

function remainingMs(deadline: number | undefined, limitMs: number): number {
  return deadline === undefined ? limitMs : Math.min(limitMs, deadline - Date.now());
}

function deadlineReached(deadline: number | undefined): boolean {
  return deadline !== undefined && Date.now() >= deadline;
}

async function providerJson(url: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<unknown> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(Math.max(1, timeoutMs)) });
  if (!response.ok) throw new Error(`discovery provider returned HTTP ${response.status}`);
  return response.json();
}

async function discover(programme: StreamSelectionProgramme, env: StreamSelectionEnv, deadline?: number): Promise<{
  candidates: DiscoveryCandidate[];
  providerAvailable: boolean;
  failedSearches: string[];
}> {
  const zileanUrl = new URL("/dmm/filtered", env.ZILEAN_ORIGIN || ZILEAN_ORIGIN);
  zileanUrl.searchParams.set("ImdbId", programme.imdbId);
  if (programme.season !== undefined) zileanUrl.searchParams.set("Season", String(programme.season));
  if (programme.episode !== undefined) zileanUrl.searchParams.set("Episode", String(programme.episode));

  const episodeQuery = programme.season !== undefined && programme.episode !== undefined
    ? ` S${String(programme.season).padStart(2, "0")}E${String(programme.episode).padStart(2, "0")}`
    : "";
  const yearQuery = programme.year ? ` ${programme.year}` : "";
  const knabenUrl = new URL("/v1", env.KNABEN_ORIGIN || KNABEN_ORIGIN);
  const queries = programme.season !== undefined
    ? [`${programme.title}${episodeQuery}`, `${programme.title} S${String(programme.season).padStart(2, "0")}`]
    : [`${programme.title}${yearQuery}`];
  const timeoutMs = remainingMs(deadline, REQUEST_TIMEOUT_MS);
  const results = await Promise.allSettled([
    providerJson(zileanUrl.toString(), undefined, timeoutMs),
    ...queries.map((query) => providerJson(knabenUrl.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        search_type: "100%",
        search_field: "title",
        query,
        order_by: "seeders",
        order_direction: "desc",
        size: 50,
        hide_unsafe: true,
        hide_xxx: true,
      }),
    }, timeoutMs)),
  ]);
  const candidates = [
    ...(results[0].status === "fulfilled" ? zileanCandidates(results[0].value, programme) : []),
    ...results.slice(1).flatMap((result) => result.status === "fulfilled" ? knabenCandidates(result.value, programme) : []),
  ];
  return {
    candidates: rankCandidates(candidates),
    providerAvailable: results.some((result) => result.status === "fulfilled"),
    failedSearches: results.flatMap((result, index) => result.status === "rejected"
      ? [index === 0 ? "zilean" : index === 1 ? "knaben_episode" : "knaben_season"] : []),
  };
}

async function pause(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForTorrent(
  token: string,
  env: StreamSelectionEnv,
  id: string,
  ready: (info: TorrentInfo) => boolean,
  timeoutMs: number,
  deadline?: number,
): Promise<TorrentInfo> {
  const startedAt = performance.now();
  let lastInfo: TorrentInfo | null = null;
  do {
    // Past the deadline the torrent is left as it is: still pending, never misjudged.
    if (deadlineReached(deadline)) break;
    let info: TorrentInfo;
    try {
      info = await getTorBoxTorrent(token, env, id, true, remainingMs(deadline, REQUEST_TIMEOUT_MS));
    } catch (error) {
      if (deadlineReached(deadline)) break;
      throw error;
    }
    lastInfo = info;
    if (ready(info)) return info;
    if (torBoxTorrentIsTerminal(info)) {
      throw new TorrentTerminalError(info.status);
    }
    await pause(POLL_INTERVAL_MS);
  } while (performance.now() - startedAt < timeoutMs);
  throw new TorrentDownloadPendingError(lastInfo);
}

class TorrentDownloadPendingError extends Error {
  constructor(readonly info: TorrentInfo | null) {
    super("torrent is downloading");
  }
}

class TorrentTerminalError extends Error {
  constructor(readonly status: string) {
    super(`TorBox torrent entered ${status} state`);
  }
}

/** Lower-case words only, with accents and apostrophes dropped: "A Bug's Life" is "a bugs life". */
function normalizedName(value: string): string {
  return value.normalize("NFD").replaceAll(/[\u0300-\u036f'’]/g, "").toLowerCase().replaceAll(/[^a-z0-9]+/g, " ").trim();
}

// What a release name puts straight after the title when it leaves the year out.
const RELEASE_TAG = /^(?:\d{3,4}[pi]|4k|uhd|blu ?ray|b[dr]rip|dvd|hd|web|x26[45]|h ?26[45]|hevc|remux|extended|remastered)/;
// A collection's other films are full length. Trailers and extras are far smaller than the film.
const FEATURE_SIZE_RATIO = 0.25;

/** Whether a name inside a torrent is this movie, and not another film from the same series. */
export function nameMatchesMovie(name: string, title: string, year?: number): boolean {
  const wanted = normalizedName(title);
  const numbered = normalizedName(name);
  const isTitled = (words: string) => words === wanted || words.startsWith(`${wanted} `);
  // Collections often number their files: "02 - Toy Story 2". Some titles start with a number too.
  const words = [numbered, numbered.replace(/^\d{1,2} /, "")].find(isTitled);
  if (!wanted || words === undefined) return false;
  const rest = words.slice(wanted.length).trim();
  const namedYear = /^(?:19|20)\d{2}(?= |$)/.exec(rest)?.[0];
  if (namedYear) return year === undefined || Number(namedYear) === year;
  return rest === "" || RELEASE_TAG.test(rest);
}

function movieFiles(videos: TorrentFile[], programme: StreamSelectionProgramme): TorrentFile[] {
  const matching = videos.filter((file) => {
    const segments = file.path.split("/");
    const names = [segments.at(-1)!.replace(/\.[a-z0-9]+$/i, "")];
    // A collection may keep each film in a folder of its own. The top folder names the whole torrent.
    if (segments.length > 2) names.push(segments.at(-2)!);
    return names.some((name) => nameMatchesMovie(name, programme.title, programme.year));
  });
  if (matching.length > 0) return matching;
  const largest = Math.max(...videos.map((file) => file.bytes));
  const features = videos.filter((file) => file.bytes >= largest * FEATURE_SIZE_RATIO);
  // With several films and none recognised, guessing would play the wrong one.
  return features.length === 1 ? features : [];
}

function selectedFile(files: TorrentFile[], programme: StreamSelectionProgramme): TorrentFile {
  const videos = files.filter((file) => /\.(mkv|mp4|m4v|avi|webm|ts)$/i.test(file.path));
  const candidates = programme.season !== undefined && programme.episode !== undefined
    ? videos.filter((file) => releaseMatchesEpisode(file.path, programme.season!, programme.episode!))
    : movieFiles(videos, programme);
  const file = [...candidates].sort((left, right) => right.bytes - left.bytes || left.path.localeCompare(right.path))[0];
  if (!file) throw new Error("torrent does not contain the requested video file");
  return file;
}

async function cachedCandidate(
  candidate: DiscoveryCandidate,
  programme: StreamSelectionProgramme,
  token: string,
  env: StreamSelectionEnv,
  cachedOnly: boolean,
  cleanup: (torrentId: string) => Promise<void>,
  cacheCheckTimeoutMs = CACHE_CHECK_TIMEOUT_MS,
  deadline?: number,
): Promise<{
  torrentId: string;
  file: TorrentFile | null;
  downloadPending: boolean;
  progress: number;
} | { rejectedReason: string } | null> {
  let addedId: string | null = null;
  let matchedFile: TorrentFile | null = null;
  let stage = cachedOnly ? "add-cached-torrent" : "add-torrent";
  try {
    // Creation is never cut short: an aborted create may still allocate a torrent that
    // nothing would then clean up. Every later wait fits within the deadline.
    addedId = await createTorBoxTorrent(token, env, candidate.magnet, cachedOnly);
    stage = "load-files";
    const beforeSelection = await waitForTorrent(
      token,
      env,
      addedId,
      (info) => info.files.length > 0,
      REQUEST_TIMEOUT_MS,
      deadline,
    );
    stage = "match-file";
    const file = selectedFile(beforeSelection.files, programme);
    matchedFile = file;
    stage = "confirm-download";
    const downloaded = await waitForTorrent(
      token,
      env,
      addedId,
      (info) => info.ready,
      cacheCheckTimeoutMs,
      deadline,
    );
    return { torrentId: addedId, file, downloadPending: false, progress: downloaded.progress };
  } catch (error) {
    if (!cachedOnly && programme.season !== undefined && error instanceof TorrentDownloadPendingError && addedId && stage === "load-files") {
      return { torrentId: addedId, file: null, downloadPending: true, progress: error.info?.progress ?? 0 };
    }
    if (error instanceof TorrentDownloadPendingError && addedId && matchedFile && stage === "confirm-download") {
      return {
        torrentId: addedId,
        file: matchedFile,
        downloadPending: true,
        progress: error.info?.progress ?? 0,
      };
    }
    // A deadline-shortened metadata wait says nothing about the candidate, so it must
    // not be quarantined as a metadata timeout.
    const interruptedByDeadline = error instanceof TorrentDownloadPendingError
      && stage === "load-files"
      && deadlineReached(deadline);
    const notCached = error instanceof TorBoxRequestError
      && (/cache/i.test(error.code ?? "") || /not cached/i.test(error.message));
    if (cachedOnly && notCached) return { rejectedReason: "not_cached" };
    const candidateHttpFailure = error instanceof TorBoxRequestError
      && error.status >= 400
      && error.status < 500
      && ![401, 403, 429].includes(error.status);
    const rejectedReason = interruptedByDeadline ? null : error instanceof TorrentTerminalError
      ? error.status
      : error instanceof TorrentDownloadPendingError && stage === "load-files"
        ? "metadata_timeout"
        : stage === "match-file"
          ? "file_mismatch"
          : candidateHttpFailure && stage.startsWith("add-")
            ? "magnet_rejected"
            : candidateHttpFailure
              ? "torrent_rejected"
              : null;
    console.warn(JSON.stringify({
      message: "stream candidate rejected",
      stage,
      reason: error instanceof Error ? error.message : "unknown error",
    }));
    if (addedId) {
      try { await cleanup(addedId); } catch { /* best-effort cleanup */ }
    }
    return rejectedReason ? { rejectedReason } : null;
  }
}

async function quarantineInfoHash(
  db: D1Database,
  householdId: string,
  programmeId: string,
  contentType: StreamContentType,
  videoId: string,
  hash: string,
  reason: string,
  now: Date,
): Promise<void> {
  await db.prepare(`INSERT INTO stream_candidate_failures
    (household_id, programme_id, content_type, video_id, info_hash, reason, failed_at, retry_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (household_id, content_type, video_id, info_hash) DO UPDATE SET
      reason = excluded.reason,
      failed_at = excluded.failed_at,
      retry_at = excluded.retry_at`)
    .bind(
      householdId,
      programmeId,
      contentType,
      videoId,
      hash,
      reason,
      now.toISOString(),
      new Date(now.getTime() + (reason === "metadata_timeout" ? METADATA_TIMEOUT_MS : CANDIDATE_RETRY_DELAY_MS)).toISOString(),
    )
    .run();
}

async function quarantineCandidate(
  db: D1Database,
  row: StoredSelection,
  reason: string,
  now: Date,
): Promise<void> {
  await quarantineInfoHash(
    db,
    row.household_id,
    row.programme_id,
    row.content_type,
    row.video_id,
    row.info_hash,
    reason,
    now,
  );
}

async function quarantinedInfoHashes(
  db: D1Database,
  householdId: string,
  contentType: StreamContentType,
  videoId: string,
  now: Date,
): Promise<Set<string>> {
  const { results } = await db.prepare(`SELECT info_hash FROM stream_candidate_failures
    WHERE household_id = ? AND content_type = ? AND video_id = ? AND retry_at > ?`)
    .bind(householdId, contentType, videoId, now.toISOString())
    .all<{ info_hash: string }>();
  return new Set(results.map((row) => row.info_hash));
}

async function cachedSelection(
  db: D1Database,
  householdId: string,
  contentType: StreamContentType,
  videoId: string,
  torBoxToken: string,
  env: StreamSelectionEnv,
  now: Date,
  programmeHint?: StreamSelectionProgramme,
): Promise<StoredSelectionState | null> {
  const row = await db.prepare(`SELECT * FROM stream_selections
    WHERE household_id = ? AND content_type = ? AND video_id = ?`)
    .bind(householdId, contentType, videoId)
    .first<StoredSelection>();
  if (!row) return null;
  if (Date.parse(row.stale_at) > now.getTime()) {
    const selection = storedSelection(row);
    if (row.download_pending !== 1 && row.file_id >= 0) return { selection, downloadPending: false };
    let info: TorrentInfo;
    try {
      info = await getTorBoxTorrent(torBoxToken, env, row.torrent_id, true);
    } catch (error) {
      console.warn(JSON.stringify({
        message: "pending stream status unavailable",
        reason: error instanceof Error ? error.message : "unknown error",
      }));
      return { selection, downloadPending: true };
    }
    let rejection: string | null = null;
    if (row.file_id === UNMATCHED_FILE_ID) {
      if (torBoxTorrentIsTerminal(info)) {
        rejection = info.status;
      } else if (info.files.length > 0) {
        const programme = programmeHint ?? await canonicalProgramme(db, householdId, contentType, videoId);
        let file: TorrentFile | null = null;
        try { if (programme) file = selectedFile(info.files, programme); } catch { /* definitive file mismatch */ }
        if (!file) {
          rejection = "file_mismatch";
        } else {
          // Even a ready torrent must pass matching before the placeholder is replaced.
          selection.fileId = file.id;
          selection.filename = file.path.replace(/^.*\//, "");
          row.last_progress_at = now.toISOString();
          await db.prepare(`UPDATE stream_selections SET file_id = ?, filename = ?, last_progress_at = ?
            WHERE household_id = ? AND content_type = ? AND video_id = ? AND torrent_id = ? AND download_pending = 1`)
            .bind(file.id, selection.filename, row.last_progress_at, householdId, contentType, videoId, row.torrent_id).run();
        }
      } else if (now.getTime() - Date.parse(row.selected_at) < METADATA_TIMEOUT_MS) {
        return { selection, downloadPending: true };
      } else {
        rejection = "metadata_timeout";
      }
    }
    if (!rejection && info.ready && selection.fileId >= 0) {
      await db.prepare(`UPDATE stream_selections SET download_pending = 0
        WHERE household_id = ? AND content_type = ? AND video_id = ? AND torrent_id = ?`)
        .bind(householdId, contentType, videoId, row.torrent_id).run();
      return { selection, downloadPending: false };
    }
    if (rejection) {
      await quarantineCandidate(db, row, rejection, now);
    } else if (!torBoxTorrentIsTerminal(info)) {
      const lastHealthyAt = Date.parse(row.last_progress_at ?? row.selected_at);
      if (info.progress > row.last_progress || info.speed > 0) {
        await db.prepare(`UPDATE stream_selections
          SET last_progress = ?, last_progress_at = ?
          WHERE household_id = ? AND content_type = ? AND video_id = ? AND torrent_id = ?`)
          .bind(
            Math.max(info.progress, row.last_progress),
            now.toISOString(),
            householdId,
            contentType,
            videoId,
            row.torrent_id,
          )
          .run();
        return { selection, downloadPending: true };
      }
      if (!Number.isFinite(lastHealthyAt) || now.getTime() - lastHealthyAt < DOWNLOAD_STALL_TIMEOUT_MS) {
        return { selection, downloadPending: true };
      }
      await quarantineCandidate(db, row, "stalled", now);
    } else {
      await quarantineCandidate(db, row, info.status, now);
    }
    await db.prepare(`DELETE FROM stream_selections
      WHERE household_id = ? AND content_type = ? AND video_id = ? AND torrent_id = ?`)
      .bind(householdId, contentType, videoId, row.torrent_id).run();
    try { await deleteUnreferencedStreamTorrent(db, householdId, torBoxToken, env, row.torrent_id); } catch { /* allow a new candidate */ }
    return null;
  }
  if (row.download_pending === 1) await quarantineCandidate(db, row, "expired", now);
  await db.prepare(`DELETE FROM stream_selections
    WHERE household_id = ? AND content_type = ? AND video_id = ?`)
    .bind(householdId, contentType, videoId)
    .run();
  try {
    await deleteUnreferencedStreamTorrent(db, householdId, torBoxToken, env, row.torrent_id);
  } catch { /* stale local state must not block reselection */ }
  return null;
}

async function storeSelection(
  db: D1Database,
  selection: StreamSelection,
  downloadPending = false,
  progress = 0,
): Promise<StoredSelectionState> {
  await db.prepare(`INSERT INTO stream_selections
    (household_id, programme_id, content_type, video_id, torrent_id, info_hash, file_id, filename,
      quality, seeders, selected_at, stale_at, download_pending, last_progress, last_progress_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (household_id, content_type, video_id) DO NOTHING`)
    .bind(
      selection.householdId,
      selection.programmeId,
      selection.contentType,
      selection.videoId,
      selection.torrentId,
      selection.infoHash,
      selection.fileId,
      selection.filename,
      selection.quality,
      selection.seeders,
      selection.selectedAt,
      selection.staleAt,
      downloadPending ? 1 : 0,
      progress,
      downloadPending ? selection.selectedAt : null,
    )
    .run();
  const stored = await db.prepare(`SELECT * FROM stream_selections
    WHERE household_id = ? AND content_type = ? AND video_id = ?`)
    .bind(selection.householdId, selection.contentType, selection.videoId)
    .first<StoredSelection>();
  if (!stored) throw new Error("stream selection was not stored");
  return { selection: storedSelection(stored), downloadPending: stored.download_pending === 1 };
}

function selectionFromCandidate(
  householdId: string,
  contentType: StreamContentType,
  videoId: string,
  programme: StreamSelectionProgramme,
  candidate: DiscoveryCandidate,
  torrent: { torrentId: string; file: TorrentFile | null },
  now: Date,
): StreamSelection {
  return {
    householdId,
    programmeId: programme.programmeId,
    contentType,
    videoId,
    torrentId: torrent.torrentId,
    infoHash: candidate.infoHash,
    fileId: torrent.file?.id ?? UNMATCHED_FILE_ID,
    filename: torrent.file?.path.replace(/^.*\//, "") ?? "",
    quality: candidate.quality,
    seeders: candidate.seeders,
    selectedAt: now.toISOString(),
    staleAt: new Date(now.getTime() + SELECTION_TTL_MS).toISOString(),
  };
}

export async function selectCachedStream(
  db: D1Database,
  householdId: string,
  contentType: StreamContentType,
  videoId: string,
  torBoxToken: string,
  env: StreamSelectionEnv,
  now = new Date(),
  excludedInfoHashes: ReadonlySet<string> = new Set(),
  options: StreamSelectionOptions = {},
): Promise<StreamSelection | null> {
  let diagnostics: StreamDiscoveryDiagnostics | undefined;
  const report = (outcome: StreamSelectionOutcome) => options.onOutcome?.(
    diagnostics ? { ...outcome, diagnostics } : outcome,
  );
  const existing = await cachedSelection(
    db,
    householdId,
    contentType,
    videoId,
    torBoxToken,
    env,
    now,
    options.programme,
  );
  if (existing && !excludedInfoHashes.has(existing.selection.infoHash)) {
    report({ status: pendingOutcome(existing), candidateCount: 1 });
    return existing.downloadPending ? null : existing.selection;
  }
  if (existing) {
    await db.prepare(`DELETE FROM stream_selections
      WHERE household_id = ? AND content_type = ? AND video_id = ?`)
      .bind(householdId, contentType, videoId)
      .run();
    try {
      await deleteUnreferencedStreamTorrent(db, householdId, torBoxToken, env, existing.selection.torrentId);
    } catch { /* an excluded remote torrent must not block reselection */ }
  }
  const programme = options.programme ?? await canonicalProgramme(db, householdId, contentType, videoId);
  if (!programme) {
    report({ status: "no_candidates", candidateCount: 0 });
    return null;
  }

  if (deadlineReached(options.deadline)) {
    report({ status: "deadline_reached", candidateCount: 0 });
    return null;
  }
  const quarantinedHashes = await quarantinedInfoHashes(db, householdId, contentType, videoId, now);
  const discovery = await discover(programme, env, options.deadline);
  diagnostics = { failedSearches: discovery.failedSearches, cacheLookup: "unavailable", cachedCandidates: 0, cacheChecks: 0, rejections: {} };
  const candidates = discovery.candidates;
  const eligibleCandidates = candidates.filter((candidate) =>
    !excludedInfoHashes.has(candidate.infoHash) && !quarantinedHashes.has(candidate.infoHash));
  let lastRejectedReason: string | null = null;
  let temporarilyUnavailable = false;
  const maxCacheChecks = Math.max(1, Math.min(MAX_CACHE_CHECKS, options.maxCacheChecks ?? MAX_CACHE_CHECKS));
  const cacheCheckTimeoutMs = Math.max(POLL_INTERVAL_MS, options.cacheCheckTimeoutMs ?? CACHE_CHECK_TIMEOUT_MS);
  // Broaden cache discovery without creating more torrents. On lookup failure,
  // preserve the existing bounded inspection path (including stale cache misses).
  let cacheCandidates = eligibleCandidates;
  try {
    const cachedHashes = await cachedTorBoxHashes(
      torBoxToken,
      env,
      eligibleCandidates.slice(0, 100).map((candidate) => candidate.infoHash),
      remainingMs(options.deadline, REQUEST_TIMEOUT_MS),
    );
    diagnostics.cacheLookup = "available";
    diagnostics.cachedCandidates = cachedHashes.size;
    cacheCandidates = [
      ...eligibleCandidates.filter((candidate) => cachedHashes.has(candidate.infoHash)),
      ...eligibleCandidates.filter((candidate) => !cachedHashes.has(candidate.infoHash)),
    ];
  } catch { /* Cache lookup is an optimization, never a playback dependency. */ }
  const cleanup = (torrentId: string) => deleteUnreferencedStreamTorrent(db, householdId, torBoxToken, env, torrentId);
  const rejectedHashes = new Set<string>();
  for (const candidate of cacheCandidates.slice(0, maxCacheChecks)) {
    if (deadlineReached(options.deadline)) break;
    diagnostics.cacheChecks += 1;
    const cached = await cachedCandidate(
      candidate, programme, torBoxToken, env, true, cleanup, cacheCheckTimeoutMs, options.deadline,
    );
    if (!cached) {
      temporarilyUnavailable = true;
      continue;
    }
    if ("rejectedReason" in cached) {
      diagnostics.rejections[cached.rejectedReason] = (diagnostics.rejections[cached.rejectedReason] ?? 0) + 1;
      if (cached.rejectedReason === "not_cached") continue;
      lastRejectedReason = cached.rejectedReason;
      rejectedHashes.add(candidate.infoHash);
      await quarantineInfoHash(
        db,
        householdId,
        programme.programmeId,
        contentType,
        videoId,
        candidate.infoHash,
        cached.rejectedReason,
        now,
      );
      continue;
    }
    const selection = selectionFromCandidate(householdId, contentType, videoId, programme, candidate, cached, now);
    try {
      const stored = await storeSelection(db, selection, cached.downloadPending, cached.progress);
      if (stored.selection.torrentId !== selection.torrentId) {
        try {
          await deleteUnreferencedStreamTorrent(db, householdId, torBoxToken, env, selection.torrentId);
        } catch { /* the concurrent winner remains valid */ }
      }
      report({ status: pendingOutcome(stored), candidateCount: candidates.length });
      return stored.downloadPending ? null : stored.selection;
    } catch (error) {
      try {
        await deleteUnreferencedStreamTorrent(db, householdId, torBoxToken, env, cached.torrentId);
      } catch { /* preserve the storage error */ }
      throw error;
    }
  }
  const downloadCandidate = eligibleCandidates.find((candidate) => !rejectedHashes.has(candidate.infoHash));
  if (contentType === "series" && downloadCandidate && !deadlineReached(options.deadline)) {
    const candidate = downloadCandidate;
    const pending = await cachedCandidate(
      candidate, programme, torBoxToken, env, false, cleanup, cacheCheckTimeoutMs, options.deadline,
    );
    if (!pending) {
      temporarilyUnavailable = true;
    } else if ("rejectedReason" in pending) {
      diagnostics.rejections[pending.rejectedReason] = (diagnostics.rejections[pending.rejectedReason] ?? 0) + 1;
      lastRejectedReason = pending.rejectedReason;
      await quarantineInfoHash(
        db,
        householdId,
        programme.programmeId,
        contentType,
        videoId,
        candidate.infoHash,
        pending.rejectedReason,
        now,
      );
    } else {
      const selection = selectionFromCandidate(
        householdId,
        contentType,
        videoId,
        programme,
        candidate,
        pending,
        now,
      );
      try {
        const stored = await storeSelection(db, selection, pending.downloadPending, pending.progress);
        if (stored.selection.torrentId !== selection.torrentId) {
          try {
            await deleteUnreferencedStreamTorrent(db, householdId, torBoxToken, env, selection.torrentId);
          } catch { /* the concurrent winner remains valid */ }
        }
        report({ status: pendingOutcome(stored), candidateCount: candidates.length });
        return stored.downloadPending ? null : stored.selection;
      } catch (error) {
        try {
          await deleteUnreferencedStreamTorrent(db, householdId, torBoxToken, env, selection.torrentId);
        } catch { /* preserve the storage error */ }
        throw error;
      }
    }
  }
  // Only a completed search with no results is definitive once the deadline has passed.
  if (deadlineReached(options.deadline) && !(candidates.length === 0 && discovery.failedSearches.length === 0)) {
    report({ status: "deadline_reached", candidateCount: candidates.length });
  } else if (candidates.length === 0) report({
    status: discovery.providerAvailable ? "no_candidates" : "temporarily_unavailable",
    candidateCount: 0,
  });
  else if (eligibleCandidates.length === 0) report({ status: "candidates_exhausted", candidateCount: candidates.length });
  else if (lastRejectedReason) report({ status: "candidate_rejected", candidateCount: candidates.length, reason: lastRejectedReason });
  else if (temporarilyUnavailable) report({ status: "temporarily_unavailable", candidateCount: candidates.length });
  else report({ status: "candidates_exhausted", candidateCount: candidates.length });
  return null;
}
