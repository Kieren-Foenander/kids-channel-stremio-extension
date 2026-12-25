-- Moves the Channel on, but only from the state it was read in. Otherwise the position comes out null,
-- which the table refuses, and that undoes the whole batch this runs in.
insert into movie_channel_state (
  household_id, channel_id, cycle, current_position, selection_seed, initialized_at, revision, finishes_at
) values (
  :household_id,
  :channel_id,
  :cycle,
  case
    when exists (
      select 1 from movie_channel_state state
      where state.channel_id = :channel_id
        and state.revision = :read_revision::nullable(integer) and state.selection_seed = :read_seed::nullable(text)
    ) then :position::integer
    when :read_revision::nullable(integer) is null
      and not exists (select 1 from movie_channel_state state where state.channel_id = :channel_id) then :position::integer
  end,
  :seed,
  :now,
  coalesce(:read_revision::nullable(integer), 0) + 1,
  :finishes_at
)
on conflict (channel_id) do update set
  cycle = excluded.cycle,
  current_position = excluded.current_position,
  selection_seed = excluded.selection_seed,
  revision = excluded.revision,
  finishes_at = excluded.finishes_at
