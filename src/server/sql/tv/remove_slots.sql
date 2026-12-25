delete from channel_schedule
where channel_id = :channel_id and (position, video_id) not in (
  select slot.position, slot.video_id from :slots::rows(position integer not null, video_id text not null) as slot
)
