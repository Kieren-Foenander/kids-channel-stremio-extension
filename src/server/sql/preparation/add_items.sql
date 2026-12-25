insert into tv_preparation_items (
  run_id, channel_id, position, sequence, programme_id, video_id, show_title, season, episode, episode_title,
  status, updated_at
)
select :run_id, item.channel_id, item.position, item.sequence, item.programme_id, item.video_id, item.show_title,
  item.season, item.episode, item.episode_title, 'queued', :now
from :items::rows(
  channel_id text not null, position integer not null, sequence integer not null, programme_id text not null,
  video_id text not null, show_title text not null, season integer not null, episode integer not null,
  episode_title text not null
) as item
