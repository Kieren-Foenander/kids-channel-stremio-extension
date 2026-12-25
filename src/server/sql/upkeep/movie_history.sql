delete from movie_playback_history
where id in (
  select ranked.id from (
    select id, row_number() over (partition by channel_id order by played_at desc, id desc) as place
    from movie_playback_history
  ) ranked
  where ranked.place > 10
)
