insert into channel_schedule (household_id, channel_id, position, programme_id, video_id, scheduled_at)
select :household_id, :channel_id, slot.position, slot.programme_id, slot.video_id, :now
from :slots::rows(position integer not null, programme_id text not null, video_id text not null) as slot
where true
on conflict (channel_id, position) do nothing
