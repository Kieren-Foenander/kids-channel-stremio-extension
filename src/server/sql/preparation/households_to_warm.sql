-- Households with a TorBox account where one of the next five programmes has no stream ready, and no
-- run is at work on it. A run past its deadline was lost, so it does not count.
select household.id
from households household
where household.torbox_token_ciphertext is not null
  and not exists (
    select 1 from tv_preparation_runs run
    where run.household_id = household.id and run.status in ('queued', 'running') and run.deadline_at > :now
  )
  and exists (
    select 1
    from channels channel
    join channel_state state on state.channel_id = channel.id
    join channel_schedule slot
      on slot.channel_id = channel.id
        and slot.position >= state.current_position and slot.position < state.current_position + 5
    where channel.household_id = household.id
      and not exists (
        select 1 from stream_selections stream
        where stream.household_id = household.id and stream.content_type = 'series' and stream.video_id = slot.video_id
          and stream.download_pending = 0 and stream.stale_at > :now
      )
  )
order by household.created_at, household.id
limit 100
