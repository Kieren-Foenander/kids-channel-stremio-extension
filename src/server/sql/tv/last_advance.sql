-- The advance that brought the Channel to where it is now, if it can still be undone.
select history.id, history.from_position as "fromPosition", history.previous_programme_id as "programmeId",
  history.previous_video_id as "videoId", history.progress_before_json as before, history.progress_after_json as after
from channel_state state
join tv_advancement_history history
  on history.channel_id = state.channel_id and history.target_position = state.current_position
where state.channel_id = :channel_id and history.undone_at is null
order by history.advanced_at desc
limit 1
