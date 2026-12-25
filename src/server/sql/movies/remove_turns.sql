delete from movie_rotation
where channel_id = :channel_id and cycle = :cycle and (position, programme_id) not in (
  select turn.position, turn.programme_id
  from :turns::rows(position integer not null, programme_id text not null) as turn
)
