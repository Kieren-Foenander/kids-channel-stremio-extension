select id, imdb_id as "imdbId", title, played_at as "playedAt"
from movie_playback_history
where channel_id = :channel_id
order by played_at desc
limit :limit
