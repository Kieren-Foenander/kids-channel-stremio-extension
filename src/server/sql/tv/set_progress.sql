-- Moves Show Progress on (or back), only where it still is what it was read as.
update channel_assignments set next_video_id = change.after
from :changes::rows(programme_id text not null, before text, after text) as change
where channel_assignments.channel_id = :channel_id
  and channel_assignments.programme_id = change.programme_id
  and channel_assignments.next_video_id is change.before
