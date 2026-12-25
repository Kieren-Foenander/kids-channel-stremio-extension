insert into channel_assignments (channel_id, programme_id, next_video_id, created_at)
select assignment.channel_id, :programme_id, assignment.next_video_id, :now
from :assignments::rows(channel_id text not null, next_video_id text) as assignment
where true
on conflict (channel_id, programme_id) do nothing
