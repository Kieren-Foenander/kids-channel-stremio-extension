select slot.position, slot.programme_id as "programmeId", slot.video_id as "videoId"
from channel_state state
join channel_schedule slot on slot.channel_id = state.channel_id and slot.position >= state.current_position
where state.channel_id = :channel_id
order by slot.position
