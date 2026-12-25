delete from channel_schedule
where channel_id = :channel_id
  and exists (
    select 1 from channel_state state
    where state.channel_id = :channel_id and state.revision = :revision and state.selection_seed = :seed
  )
