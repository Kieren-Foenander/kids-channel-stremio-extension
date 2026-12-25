-- The last ten of each Channel stay, and the one that can still be undone, however old it is.
delete from tv_advancement_history
where id in (
  select ranked.id from (
    select id, channel_id, target_position, undone_at,
      row_number() over (partition by channel_id order by advanced_at desc, id desc) as place
    from tv_advancement_history
  ) ranked
  left join channel_state state on state.channel_id = ranked.channel_id
  where ranked.place > 10 and (ranked.undone_at is not null or ranked.target_position is not state.current_position)
)
