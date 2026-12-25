-- Every change to a TV Channel's schedule now checks that nobody else changed it first, as Movie
-- Channels already do with their own revision.
ALTER TABLE channel_state ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channel_state ADD COLUMN changed_at TEXT;

-- Whether this app added the torrent to the TorBox account. Only those are ever deleted there.
-- Rows from before this column count as not ours: they expire within a day.
ALTER TABLE stream_selections ADD COLUMN torrent_added INTEGER NOT NULL DEFAULT 0 CHECK (torrent_added IN (0, 1));

-- Finds the torrents to delete again without reading every Household's streams.
CREATE INDEX stream_selections_added_idx ON stream_selections (stale_at) WHERE torrent_added = 1;

-- When Cinemeta was last asked for the show's new episodes.
ALTER TABLE canonical_shows ADD COLUMN episodes_checked_at TEXT;

CREATE INDEX canonical_shows_checked_idx ON canonical_shows (episodes_checked_at);

-- Finds every Household's copy of a show when it gets a new episode.
CREATE INDEX approved_programmes_title_idx ON approved_programmes (imdb_id, content_type);
