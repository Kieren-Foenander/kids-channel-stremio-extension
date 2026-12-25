select video_id as id, season, episode, title, released_at as released, overview
from canonical_show_episodes
where show_imdb_id = :imdb_id
order by season, episode
