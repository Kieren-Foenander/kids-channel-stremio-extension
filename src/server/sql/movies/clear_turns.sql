delete from movie_rotation
where channel_id = :channel_id
  and exists (
    select 1 from movie_channel_state state
    where state.channel_id = :channel_id and state.revision = :revision and state.selection_seed = :seed
  )
