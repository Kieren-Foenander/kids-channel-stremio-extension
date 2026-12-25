select show.title, episode.video_id as "videoId", episode.season, episode.episode, episode.title as "episodeTitle",
  history.advanced_at as "playedAt"
from tv_advancement_history history
join approved_programmes programme on programme.id = history.previous_programme_id
join canonical_shows show on show.imdb_id = programme.imdb_id
join canonical_show_episodes episode
  on episode.show_imdb_id = programme.imdb_id and episode.video_id = history.previous_video_id
where history.channel_id = :channel_id
order by history.advanced_at desc
limit 10
