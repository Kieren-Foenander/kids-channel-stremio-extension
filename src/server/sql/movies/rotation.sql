-- The Current Programme and the movies after it in this cycle.
select state.cycle, turn.position, programme.id as "programmeId", programme.imdb_id as "imdbId", programme.title,
  programme.description, programme.poster, programme.background, programme.release_info as "releaseInfo",
  programme.approved_at as "approvedAt"
from movie_channel_state state
join movie_rotation turn
  on turn.channel_id = state.channel_id and turn.cycle = state.cycle and turn.position >= state.current_position
join approved_programmes programme on programme.id = turn.programme_id
where state.channel_id = :channel_id
order by turn.position
limit :limit
