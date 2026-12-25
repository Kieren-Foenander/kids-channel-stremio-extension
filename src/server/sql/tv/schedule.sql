select slot.position, slot.programme_id as "programmeId", programme.imdb_id as "imdbId",
  show.title, show.poster, show.background, show.release_info as "releaseInfo",
  episode.video_id as "videoId", episode.season, episode.episode, episode.title as "episodeTitle",
  episode.released_at as released, episode.overview
from channel_state state
join channel_schedule slot on slot.channel_id = state.channel_id and slot.position >= state.current_position
join approved_programmes programme on programme.id = slot.programme_id
join canonical_shows show on show.imdb_id = programme.imdb_id
join canonical_show_episodes episode on episode.show_imdb_id = programme.imdb_id and episode.video_id = slot.video_id
where state.channel_id = :channel_id
order by slot.position
limit :limit
