select programme.id as "programmeId", programme.imdb_id as "imdbId", show.title, show.release_info as "releaseInfo",
  episode.season, episode.episode
from canonical_show_episodes episode
join approved_programmes programme
  on programme.imdb_id = episode.show_imdb_id and programme.household_id = :household_id and programme.content_type = 'show'
join canonical_shows show on show.imdb_id = programme.imdb_id
where episode.video_id = :video_id
limit 1
