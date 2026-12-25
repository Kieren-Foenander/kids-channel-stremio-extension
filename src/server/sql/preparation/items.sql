select channel_id as "channelId", video_id as "videoId", show_title as "showTitle", season, episode,
  episode_title as "episodeTitle", status, message
from tv_preparation_items
where run_id = :run_id
order by sequence
