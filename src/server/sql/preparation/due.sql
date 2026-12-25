select channel_id as "channelId", position, video_id as "videoId", attempts
from tv_preparation_items
where run_id = :run_id and status not in ('ready', 'unavailable', 'cancelled')
  and (next_attempt_at is null or next_attempt_at <= :now)
order by sequence
limit :limit
