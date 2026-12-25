-- When the Current Programme of a Movie Channel counts as watched. Set when it first plays,
-- and cleared when the Channel moves on.
ALTER TABLE movie_channel_state ADD COLUMN finishes_at TEXT;
