-- The order of a cycle that is over.
delete from movie_rotation
where exists (
  select 1 from movie_channel_state state where state.channel_id = movie_rotation.channel_id and state.cycle > movie_rotation.cycle
)
