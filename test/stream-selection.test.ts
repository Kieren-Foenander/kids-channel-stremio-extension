import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  nameMatchesMovie,
  qualityFromRelease,
  rankCandidates,
  releaseMatchesEpisode,
  preparedStreamSelection,
  selectCachedStream,
  type DiscoveryCandidate,
} from "../src/stream-selection";
import { resolveCachedStream, StreamSelectionGoneError, streamSelectionContext } from "../src/stream-resolution";
import { tvPreparationOutcomeMessage, tvPreparationRetryDelayMinutes } from "../src/tv-preparation";

const selectionEnv = {
  ZILEAN_ORIGIN: "https://zilean.test",
  KNABEN_ORIGIN: "https://knaben.test",
  TORBOX_ORIGIN: "https://torbox.test/v1/api",
};

function torBox(data: unknown, success = true): Response {
  return Response.json(success ? { success: true, data } : data);
}

function magnetHash(init?: RequestInit): string {
  const magnet = (init?.body as FormData).get("magnet");
  if (typeof magnet !== "string") throw new Error("missing magnet");
  return new URL(magnet).searchParams.get("xt")!.split(":").at(-1)!;
}

function torrent(id: number, hash: string, files: Array<{ id: number; name: string; size: number }>, ready: boolean, progress = 0) {
  return {
    id,
    hash,
    download_state: ready ? "cached" : "downloading",
    download_present: ready,
    download_finished: ready,
    progress,
    download_speed: 0,
    seeds: 0,
    files,
  };
}

beforeEach(async () => {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS households (
    id TEXT PRIMARY KEY NOT NULL, secret TEXT UNIQUE NOT NULL, pin_salt TEXT NOT NULL,
    pin_hash TEXT NOT NULL, created_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS approved_programmes (
    id TEXT PRIMARY KEY NOT NULL, household_id TEXT NOT NULL, imdb_id TEXT NOT NULL,
    content_type TEXT NOT NULL, title TEXT NOT NULL, description TEXT, poster TEXT, background TEXT,
    release_info TEXT, genres_json TEXT NOT NULL DEFAULT '[]', imdb_rating TEXT, approved_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS canonical_shows (
    imdb_id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, description TEXT, poster TEXT,
    background TEXT, release_info TEXT, genres_json TEXT NOT NULL DEFAULT '[]', imdb_rating TEXT
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS canonical_show_episodes (
    show_imdb_id TEXT NOT NULL, video_id TEXT NOT NULL, season INTEGER NOT NULL,
    episode INTEGER NOT NULL, title TEXT NOT NULL, released_at TEXT NOT NULL, overview TEXT,
    PRIMARY KEY (show_imdb_id, video_id)
  )`).run();
  await env.DB.prepare(`CREATE VIEW IF NOT EXISTS show_episodes AS
    SELECT programme.id AS programme_id, episode.video_id, episode.season, episode.episode,
      episode.title, episode.released_at, episode.overview
    FROM approved_programmes programme
    JOIN canonical_show_episodes episode ON episode.show_imdb_id = programme.imdb_id
    WHERE programme.content_type = 'show'`).run();
  await env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS approved_show_metadata_insert
    AFTER INSERT ON approved_programmes WHEN NEW.content_type = 'show' BEGIN
      INSERT INTO canonical_shows
        (imdb_id, title, description, poster, background, release_info, genres_json, imdb_rating)
      VALUES (NEW.imdb_id, NEW.title, NEW.description, NEW.poster, NEW.background,
        NEW.release_info, NEW.genres_json, NEW.imdb_rating)
      ON CONFLICT(imdb_id) DO UPDATE SET title = excluded.title, description = excluded.description,
        poster = excluded.poster, background = excluded.background, release_info = excluded.release_info,
        genres_json = excluded.genres_json, imdb_rating = excluded.imdb_rating;
      UPDATE approved_programmes SET title = '', description = NULL, poster = NULL, background = NULL,
        release_info = NULL, genres_json = '[]', imdb_rating = NULL WHERE id = NEW.id;
    END`).run();
  await env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS show_episodes_insert
    INSTEAD OF INSERT ON show_episodes BEGIN
      INSERT INTO canonical_show_episodes
        (show_imdb_id, video_id, season, episode, title, released_at, overview)
      SELECT programme.imdb_id, NEW.video_id, NEW.season, NEW.episode,
        NEW.title, NEW.released_at, NEW.overview
      FROM approved_programmes programme WHERE programme.id = NEW.programme_id
      ON CONFLICT(show_imdb_id, video_id) DO UPDATE SET season = excluded.season,
        episode = excluded.episode, title = excluded.title, released_at = excluded.released_at,
        overview = excluded.overview;
    END`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS stream_selections (
    household_id TEXT NOT NULL, programme_id TEXT NOT NULL, content_type TEXT NOT NULL,
    video_id TEXT NOT NULL, torrent_id TEXT NOT NULL, info_hash TEXT NOT NULL,
    file_id INTEGER NOT NULL, filename TEXT NOT NULL, quality TEXT NOT NULL,
    seeders INTEGER NOT NULL, selected_at TEXT NOT NULL, stale_at TEXT NOT NULL,
    download_pending INTEGER NOT NULL DEFAULT 0, last_progress REAL NOT NULL DEFAULT 0,
    last_progress_at TEXT, PRIMARY KEY (household_id, content_type, video_id)
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS stream_candidate_failures (
    household_id TEXT NOT NULL, programme_id TEXT NOT NULL, content_type TEXT NOT NULL,
    video_id TEXT NOT NULL, info_hash TEXT NOT NULL, reason TEXT NOT NULL,
    failed_at TEXT NOT NULL, retry_at TEXT NOT NULL,
    PRIMARY KEY (household_id, content_type, video_id, info_hash)
  )`).run();
  await env.DB.prepare("DELETE FROM stream_candidate_failures").run();
  await env.DB.prepare("DELETE FROM stream_selections").run();
  await env.DB.prepare("DELETE FROM approved_programmes").run();
  await env.DB.prepare("DELETE FROM canonical_show_episodes").run();
  await env.DB.prepare("DELETE FROM canonical_shows").run();
  await env.DB.prepare("DELETE FROM households").run();
  await env.DB.prepare(`INSERT INTO households (id, secret, pin_salt, pin_hash, created_at)
    VALUES ('household', 'secret', 'salt', 'hash', 'now')`).run();
  await env.DB.prepare(`INSERT INTO approved_programmes
    (id, household_id, imdb_id, content_type, title, release_info, genres_json, approved_at)
    VALUES ('programme', 'household', 'tt1234567', 'show', 'Example Show', '2024', '[]', 'now')`).run();
  await env.DB.prepare(`INSERT INTO show_episodes
    (programme_id, video_id, season, episode, title, released_at)
    VALUES ('programme', 'tt1234567:1:2', 1, 2, 'Second', '2024-01-01')`).run();
  vi.restoreAllMocks();
});

afterEach(() => vi.useRealTimers());

describe("choosing a movie from a torrent", () => {
  it.each([
    ["Toy.Story.1995.1080p.BluRay.x264", "Toy Story", 1995, true],
    ["01 - Toy Story (1995)", "Toy Story", 1995, true],
    ["Toy Story 1080p", "Toy Story", 1995, true],
    ["Toy.Story.2.1999.1080p", "Toy Story", 1995, false],
    ["Toy.Story.2.1999.1080p", "Toy Story 2", 1999, true],
    ["Shrek the Third 2007", "Shrek", 2001, false],
    ["Aladdin 1992 1080p", "Aladdin", 2019, false],
    ["A.Bugs.Life.1998", "A Bug's Life", 1998, true],
    ["12 Angry Men 1957", "12 Angry Men", 1957, true],
    ["Monsters, Inc. (2001)", "Monsters, Inc.", 2001, true],
  ])("%s against %s (%i): %s", (name, title, year, expected) => {
    expect(nameMatchesMovie(name, title, year)).toBe(expected);
  });

  const sequel = { id: 2, name: "Example Collection/Example.Movie.2.2026.1080p.mkv", size: 9_000 };
  it.each([
    ["the requested film, not the largest, from a collection",
      [{ id: 1, name: "Example Collection/Example.Movie.2024.1080p.mkv", size: 5_000 }, sequel], 1],
    ["a film named only by its folder",
      [{ id: 1, name: "Example Collection/Example Movie (2024)/film.mkv", size: 5_000 }, sequel], 1],
    ["the only full-length file, whatever its name",
      [{ id: 1, name: "abc.mkv", size: 5_000 }, { id: 2, name: "trailer.mkv", size: 50 }], 1],
    ["nothing when no film in a collection is recognised",
      [{ id: 1, name: "Example Collection/Other.2020.mkv", size: 5_000 }, sequel], null],
  ])("plays %s", async (_label, files, expected) => {
    await env.DB.prepare(`INSERT INTO approved_programmes
      (id, household_id, imdb_id, content_type, title, release_info, genres_json, approved_at)
      VALUES ('movie', 'household', 'tt7654321', 'movie', 'Example Movie', '2024', '[]', 'now')`).run();
    const hash = "d".repeat(40);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("https://zilean.test/")) {
        return Response.json([{ info_hash: hash, raw_title: "Example Movie Collection 1080p" }]);
      }
      if (url.startsWith("https://knaben.test/")) return Response.json({ hits: [] });
      if (url.includes("/checkcached")) return torBox([{ hash }]);
      if (url.includes("/createtorrent")) return torBox({ torrent_id: 7 });
      if (url.includes("/mylist")) return torBox(torrent(7, hash, files, true, 1));
      return torBox(null);
    });
    const selection = await selectCachedStream(env.DB, "household", "movie", "tt7654321", "tb-token", selectionEnv);
    expect(selection?.fileId ?? null).toBe(expected);
  });
});

describe("stream candidate parsing and ranking", () => {
  it("recognises common episode and quality forms", () => {
    expect(releaseMatchesEpisode("Example.Show.S02E03.1080p.WEB-DL.mkv", 2, 3)).toBe(true);
    expect(releaseMatchesEpisode("Example Show 2x03 720p", 2, 3)).toBe(true);
    expect(releaseMatchesEpisode("Example.Show.S02E04.1080p.WEB-DL.mkv", 2, 3)).toBe(false);
    expect(qualityFromRelease("Example.Show.2160p.UHD")).toBe("2160p");
    expect(qualityFromRelease("Example.Show.1080i.HDTV")).toBe("1080p");
  });

  it("deduplicates hashes and ranks 1080p first with deterministic ties", () => {
    const candidates: DiscoveryCandidate[] = [
      { infoHash: "a".repeat(40), magnet: "magnet:a", title: "720", quality: "720p", seeders: 500 },
      { infoHash: "b".repeat(40), magnet: "magnet:b", title: "1080", quality: "1080p", seeders: 2 },
      { infoHash: "b".repeat(40), magnet: "magnet:b-long", title: "1080", quality: "1080p", seeders: 30 },
      { infoHash: "c".repeat(40), magnet: "magnet:c", title: "4K", quality: "2160p", seeders: 200 },
    ];
    expect(rankCandidates(candidates).map(({ infoHash, seeders }) => ({ infoHash, seeders }))).toEqual([
      { infoHash: "b".repeat(40), seeders: 30 },
      { infoHash: "c".repeat(40), seeders: 200 },
      { infoHash: "a".repeat(40), seeders: 500 },
    ]);
  });

  it("preserves provider relevance when quality and seed count tie", () => {
    const first: DiscoveryCandidate = { infoHash: "a".repeat(40), magnet: "magnet:a", title: "Zulu", quality: "1080p", seeders: 0, providerRank: 0 };
    const later: DiscoveryCandidate = { infoHash: "b".repeat(40), magnet: "magnet:b", title: "Alpha", quality: "1080p", seeders: 0, providerRank: 20 };
    expect(rankCandidates([later, first])).toEqual([first, later]);
  });
});

describe("Preparation Run source reporting", () => {
  it("distinguishes missing, rejected, and temporarily unavailable sources", () => {
    expect(tvPreparationOutcomeMessage({ status: "no_candidates", candidateCount: 0 })).toContain("No matching torrent sources");
    expect(tvPreparationOutcomeMessage({ status: "candidate_rejected", candidateCount: 2, reason: "file_mismatch" })).toContain("next round will try another");
    expect(tvPreparationOutcomeMessage({ status: "temporarily_unavailable", candidateCount: 1 })).toContain("could not inspect");
  });

  it("keeps downloads responsive while progressively backing off repeated source misses", () => {
    expect(tvPreparationRetryDelayMinutes({ status: "downloading", candidateCount: 1 }, 91)).toBe(5);
    expect(tvPreparationRetryDelayMinutes({ status: "no_candidates", candidateCount: 0 }, 1)).toBe(5);
    expect(tvPreparationRetryDelayMinutes({ status: "no_candidates", candidateCount: 0 }, 3)).toBe(5);
    expect(tvPreparationRetryDelayMinutes({ status: "no_candidates", candidateCount: 0 }, 4)).toBe(15);
    expect(tvPreparationRetryDelayMinutes({ status: "candidates_exhausted", candidateCount: 2 }, 7)).toBe(15);
    expect(tvPreparationRetryDelayMinutes({ status: "temporarily_unavailable", candidateCount: 0 }, 8)).toBe(30);
  });
});

describe("TorBox stream selection", () => {
  it("accepts a cached season pack, selects the exact episode, and reuses D1", async () => {
    const hash = "a".repeat(40);
    let creates = 0;
    const outbound = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.hostname === "zilean.test") return Response.json([{ raw_title: "Example Show S01 1080p", info_hash: hash, resolution: "1080p", seasons: [1], episodes: [] }]);
      if (url.hostname === "knaben.test") return Response.json({ hits: [] });
      if (url.pathname.endsWith("/torrents/createtorrent")) {
        creates += 1;
        expect((init?.body as FormData).get("add_only_if_cached")).toBe("true");
        return torBox({ torrent_id: 41 });
      }
      if (url.pathname.endsWith("/torrents/mylist")) return torBox(torrent(41, hash, [
        { id: 1, name: "/Example.Show.S01E01.mkv", size: 1_000 },
        { id: 2, name: "/Example.Show.S01E02.mkv", size: 1_000 },
      ], true));
      throw new Error(`unexpected request ${url}`);
    });

    const selection = await selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv);
    expect(selection).toMatchObject({ torrentId: "41", infoHash: hash, fileId: 2, filename: "Example.Show.S01E02.mkv" });
    const requestCount = outbound.mock.calls.length;
    expect(await selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv)).toEqual(selection);
    expect(outbound).toHaveBeenCalledTimes(requestCount);
    expect(creates).toBe(1);
  });

  it("quarantines a cached torrent with no exact episode and tries the next candidate", async () => {
    const firstHash = "a".repeat(40);
    const secondHash = "b".repeat(40);
    const created: string[] = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.hostname === "zilean.test") return Response.json([
        { raw_title: "Example.Show.S01E02.1080p", info_hash: firstHash, resolution: "1080p", seasons: [1], episodes: [2] },
        { raw_title: "Example.Show.S01E02.720p", info_hash: secondHash, resolution: "720p", seasons: [1], episodes: [2] },
      ]);
      if (url.hostname === "knaben.test") return Response.json({ hits: [] });
      if (url.pathname.endsWith("/torrents/createtorrent")) {
        const hash = magnetHash(init);
        created.push(hash);
        return torBox({ torrent_id: hash === firstHash ? 51 : 52 });
      }
      if (url.pathname.endsWith("/torrents/mylist")) {
        const id = Number(url.searchParams.get("id"));
        const hash = id === 51 ? firstHash : secondHash;
        const episode = id === 51 ? "E01" : "E02";
        return torBox(torrent(id, hash, [{ id: 2, name: `/Example.Show.S01${episode}.mkv`, size: 1_000 }], true));
      }
      if (url.pathname.endsWith("/torrents/controltorrent")) return torBox(true);
      throw new Error(`unexpected request ${url}`);
    });

    const selection = await selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv);
    expect(selection).toMatchObject({ torrentId: "52", infoHash: secondHash });
    expect(created).toEqual([firstHash, secondHash]);
    expect(await env.DB.prepare("SELECT info_hash, reason FROM stream_candidate_failures").first())
      .toMatchObject({ info_hash: firstHash, reason: "file_mismatch" });
  });

  it("falls back from cached-only checks to one download and promotes it when ready", async () => {
    const hash = "a".repeat(40);
    let downloaded = false;
    let progress = 0;
    let uncachedCreates = 0;
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.hostname === "zilean.test") return Response.json([{ raw_title: "Example.Show.S01E02.1080p", info_hash: hash, resolution: "1080p", seasons: [1], episodes: [2] }]);
      if (url.hostname === "knaben.test") return Response.json({ hits: [] });
      if (url.pathname.endsWith("/torrents/createtorrent")) {
        const cachedOnly = (init?.body as FormData).get("add_only_if_cached") === "true";
        if (cachedOnly) return torBox({ success: false, error: "TORRENT_NOT_CACHED", detail: "Torrent is not cached" }, false);
        uncachedCreates += 1;
        return torBox({ torrent_id: 61 });
      }
      if (url.pathname.endsWith("/torrents/mylist")) return torBox(torrent(61, hash, [
        { id: 2, name: "/Example.Show.S01E02.mkv", size: 1_000 },
      ], downloaded, progress));
      throw new Error(`unexpected request ${url}`);
    });

    const first = selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await first).toBeNull();
    expect(await env.DB.prepare("SELECT torrent_id, download_pending FROM stream_selections").first())
      .toMatchObject({ torrent_id: "61", download_pending: 1 });

    progress = 25;
    expect(await selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv, new Date(Date.now() + 60_000))).toBeNull();
    downloaded = true;
    expect(await selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv, new Date(Date.now() + 120_000)))
      .toMatchObject({ torrentId: "61", fileId: 2 });
    expect(uncachedCreates).toBe(1);
  });
});

// Exercise discovery, TorBox inspection, and persisted state through the public selector.
describe("TV sourcing resilience", () => {
  const hash = "d".repeat(40);
  function mockSources(options: {
    title?: string;
    zilean?: Array<Record<string, unknown>>;
    cachedHashes?: string[];
    files?: () => Array<{ id: number; name: string; size: number }>;
    uncached?: boolean;
    cacheFailure?: boolean;
  } = {}) {
    const created: Array<{ hash: string; cachedOnly: boolean }> = [];
    const deleted: number[] = [];
    const queries: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.hostname === "zilean.test") return Response.json(options.zilean ?? []);
      if (url.hostname === "knaben.test") {
        queries.push(JSON.parse(String(init?.body)).query);
        return Response.json({ hits: options.title ? [{ title: options.title, hash, seeders: 100 }] : [] });
      }
      if (url.pathname.endsWith("/torrents/checkcached")) {
        if (options.cacheFailure) return new Response("unavailable", { status: 503 });
        return torBox((options.cachedHashes ?? [hash]).map((hash) => ({ hash, size: 1000, files: [] })));
      }
      if (url.pathname.endsWith("/torrents/createtorrent")) {
        const cachedOnly = (init?.body as FormData).get("add_only_if_cached") === "true";
        created.push({ hash: magnetHash(init), cachedOnly });
        if (cachedOnly && (options.uncached || (options.cachedHashes && !options.cachedHashes.includes(magnetHash(init))))) {
          return torBox({ success: false, error: "TORRENT_NOT_CACHED" }, false);
        }
        return torBox({ torrent_id: 91 });
      }
      if (url.pathname.endsWith("/torrents/mylist")) return torBox(torrent(91, hash,
        options.files?.() ?? [{ id: 2, name: "/Example.Show.S01E02.mkv", size: 1000 }], true));
      if (url.pathname.endsWith("/torrents/controltorrent")) { deleted.push(91); return torBox(true); }
      throw new Error(`unexpected request ${url.pathname}`);
    });
    return { created, deleted, queries };
  }
  const select = (now?: Date) => selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv, now);

  it.each(["Example Show S01E02 1080p", "Example Show 2024 S01 Complete 1080p"])("finds %s through Knaben", async (title) => {
    const calls = mockSources({ title });
    expect(await select()).toMatchObject({ fileId: 2 });
    expect(calls.queries).toContain("Example Show S01E02");
    expect(calls.queries).toContain("Example Show S01");
  });

  it.each(["Example Show 2024 S01E02", "Example Show 2024 S01 Complete", "Example Show S01E02"])("admits %s when the canonical year is unknown", async (title) => {
    await env.DB.prepare("UPDATE canonical_shows SET release_info = NULL WHERE imdb_id = 'tt1234567'").run();
    mockSources({ title });
    expect(await select()).toMatchObject({ fileId: 2 });
  });

  it("still rejects unrelated title suffixes when the canonical year is unknown", async () => {
    await env.DB.prepare("UPDATE canonical_shows SET release_info = NULL WHERE imdb_id = 'tt1234567'").run();
    const calls = mockSources({ title: "Example Show Extra S01E02" });
    expect(await select()).toBeNull();
    expect(calls.created).toHaveLength(0);
  });

  it.each(["1920x1080", "1280x720"])("inspects season packs containing a %s resolution", async (resolution) => {
    mockSources({ title: `Example Show S01 Complete ${resolution}` });
    expect(await select()).toMatchObject({ fileId: 2 });
  });

  it.each(["[Group] Example Show 2024 S01E02", "[Group][WEB] Example Show S01 Complete"])("accepts leading release tags: %s", async (title) => {
    mockSources({ title });
    expect(await select()).toMatchObject({ fileId: 2 });
  });

  it.each(["Example Show S01 1x03", "Example Show S01 01x003", "[Group] Example Show Extra S01E02", "[Group] Example Show 1999 S01E02"])("preserves identity rejection for %s", async (title) => {
    const calls = mockSources({ title });
    expect(await select()).toBeNull();
    expect(calls.created).toHaveLength(0);
  });

  it.each(["Example Show 1999 S01E02", "Example Show Extra S01E02", "Example Show S02 Complete", "Example Show S01E03"])("rejects conflicting identity: %s", async (title) => {
    const calls = mockSources({ title });
    expect(await select()).toBeNull();
    expect(calls.created).toHaveLength(0);
  });

  it("finds a cached source below the first ten quality-ranked candidates", async () => {
    const entries = Array.from({ length: 11 }, (_, index) => ({
      raw_title: `Example.Show.S01E02.${index < 10 ? "1080p" : "720p"}`,
      info_hash: index.toString(16).padStart(40, "0"), seasons: [1], episodes: [2],
    }));
    const cachedHash = String(entries[10].info_hash);
    const calls = mockSources({ zilean: entries, cachedHashes: [cachedHash] });
    expect(await select()).toMatchObject({ infoHash: cachedHash });
    expect(calls.created).toEqual([{ hash: cachedHash, cachedOnly: true }]);
  });

  it("retains slow metadata, then verifies the exact file before promotion", async () => {
    let files: Array<{ id: number; name: string; size: number }> = [];
    const calls = mockSources({ title: "Example Show 2024 S01E02", uncached: true, files: () => files });
    vi.useFakeTimers();
    const first = select();
    await vi.advanceTimersByTimeAsync(12000);
    expect(await first).toBeNull();
    expect(calls.deleted).toHaveLength(0);
    expect(await env.DB.prepare("SELECT download_pending FROM stream_selections").first()).toMatchObject({ download_pending: 1 });
    expect(await preparedStreamSelection(env.DB, "household", "series", "tt1234567:1:2")).toBeNull();
    expect(await streamSelectionContext(env.DB, "household", { torrentId: "91", fileId: -1 })).toBeNull();
    await expect(resolveCachedStream(env.DB, "household", { torrentId: "91", fileId: -1 }, "tb-token", selectionEnv))
      .rejects.toBeInstanceOf(StreamSelectionGoneError);
    expect(await select(new Date(Date.now() + 5 * 60000))).toBeNull();
    files = [{ id: 2, name: "/Example.Show.S01E02.mkv", size: 1000 }];
    expect(await select(new Date(Date.now() + 6 * 60000))).toMatchObject({ fileId: 2 });
    expect(calls.created.filter((call) => !call.cachedOnly)).toHaveLength(1);
  });

  it("rejects delayed metadata for the wrong episode without promoting it", async () => {
    let files: Array<{ id: number; name: string; size: number }> = [];
    const calls = mockSources({ title: "Example Show S01E02", uncached: true, files: () => files });
    vi.useFakeTimers();
    const first = select();
    await vi.advanceTimersByTimeAsync(12000);
    expect(await first).toBeNull();
    files = [{ id: 3, name: "/Example.Show.S01E03.mkv", size: 1000 }];
    expect(await select(new Date(Date.now() + 5 * 60000))).toBeNull();
    expect(await env.DB.prepare("SELECT reason FROM stream_candidate_failures").first()).toMatchObject({ reason: "file_mismatch" });
    expect(await preparedStreamSelection(env.DB, "household", "series", "tt1234567:1:2")).toBeNull();
    expect(calls.deleted).toHaveLength(1);
  });

  it("bounds metadata waiting and uses a short retry cooldown", async () => {
    const calls = mockSources({ title: "Example Show S01E02", uncached: true, files: () => [] });
    vi.useFakeTimers();
    const first = select();
    await vi.advanceTimersByTimeAsync(12000);
    expect(await first).toBeNull();
    const expired = new Date(Date.now() + 15 * 60000);
    expect(await select(expired)).toBeNull();
    expect(await env.DB.prepare("SELECT reason, retry_at FROM stream_candidate_failures").first())
      .toMatchObject({ reason: "metadata_timeout", retry_at: new Date(expired.getTime() + 15 * 60000).toISOString() });
    expect(calls.deleted).toHaveLength(1);
    expect(await env.DB.prepare("SELECT * FROM stream_selections").first()).toBeNull();
  });

  it("starts no provider work once the playback deadline has passed", async () => {
    mockSources({ title: "Example Show S01E02" });
    const onOutcome = vi.fn();
    expect(await selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv, new Date(), new Set(), {
      onOutcome, deadline: Date.now() - 1,
    })).toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(onOutcome).toHaveBeenCalledWith({ status: "deadline_reached", candidateCount: 0 });
  });

  it("does not treat a partly interrupted search as definitive", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.hostname === "zilean.test") return Response.json([]);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    });
    const onOutcome = vi.fn();
    expect(await selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv, new Date(), new Set(), {
      onOutcome, deadline: Date.now() + 100,
    })).toBeNull();
    expect(onOutcome).toHaveBeenCalledWith(expect.objectContaining({ status: "deadline_reached", candidateCount: 0 }));
  });

  it("stops inspecting at the deadline without quarantining an interrupted candidate", async () => {
    const entries = ["1", "2", "3"].map((digit) => ({
      raw_title: `Example.Show.S01E02.1080p.${digit}`, info_hash: digit.repeat(40), seasons: [1], episodes: [2],
    }));
    const calls = mockSources({ zilean: entries, cachedHashes: entries.map((entry) => entry.info_hash), files: () => [] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    const onOutcome = vi.fn();
    const selection = selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv, new Date(), new Set(), {
      onOutcome, deadline: Date.now() + 2_000,
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await selection).toBeNull();
    expect(calls.created).toEqual([{ hash: entries[0].info_hash, cachedOnly: true }]);
    expect(calls.deleted).toHaveLength(1);
    expect(await env.DB.prepare("SELECT * FROM stream_candidate_failures").first()).toBeNull();
    expect(onOutcome).toHaveBeenCalledWith(expect.objectContaining({
      status: "deadline_reached",
      diagnostics: expect.objectContaining({ cacheChecks: 1 }),
    }));
  });

  it("falls back to bounded cache inspection when batch availability is unavailable", async () => {
    mockSources({ title: "Example Show S01E02", cacheFailure: true });
    const onOutcome = vi.fn();
    expect(await selectCachedStream(env.DB, "household", "series", "tt1234567:1:2", "tb-token", selectionEnv, new Date(), new Set(), { onOutcome }))
      .toMatchObject({ fileId: 2 });
    expect(onOutcome).toHaveBeenCalledWith(expect.objectContaining({
      status: "ready", diagnostics: expect.objectContaining({ cacheLookup: "unavailable", cacheChecks: 1 }),
    }));
  });

  it("keeps movie discovery year-specific and never starts an uncached movie", async () => {
    await env.DB.prepare(`INSERT INTO approved_programmes
      (id, household_id, imdb_id, content_type, title, release_info, genres_json, approved_at)
      VALUES ('movie', 'household', 'tt7654321', 'movie', 'Example Movie', '2024', '[]', 'now')`).run();
    const calls = mockSources({ title: "Example Movie 2024 1080p", uncached: true });
    expect(await selectCachedStream(env.DB, "household", "movie", "tt7654321", "tb-token", selectionEnv)).toBeNull();
    expect(calls.queries).toEqual(["Example Movie 2024"]);
    expect(calls.created).toEqual([{ hash, cachedOnly: true }]);
  });

  it("does not retry a file mismatch as an uncached download in the same request", async () => {
    const calls = mockSources({ title: "Example Show 2024 S01E02", files: () => [
      { id: 3, name: "/Example.Show.S01E03.mkv", size: 1000 },
    ] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await select()).toBeNull();
    expect(calls.created.filter((call) => !call.cachedOnly)).toHaveLength(0);
  });

  it("preserves a season pack used by another episode when inspection rejects a missing file", async () => {
    const calls = mockSources({ title: "Example Show S01 Complete" });
    expect(await select()).toMatchObject({ torrentId: "91", fileId: 2 });
    await env.DB.prepare(`INSERT INTO show_episodes
      (programme_id, video_id, season, episode, title, released_at)
      VALUES ('programme', 'tt1234567:1:3', 1, 3, 'Third', '2024-01-02')`).run();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await selectCachedStream(env.DB, "household", "series", "tt1234567:1:3", "tb-token", selectionEnv)).toBeNull();
    expect(calls.deleted).toHaveLength(0);
    expect(await preparedStreamSelection(env.DB, "household", "series", "tt1234567:1:2"))
      .toMatchObject({ torrentId: "91", fileId: 2 });
  });
});
