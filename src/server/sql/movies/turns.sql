select turn.position, turn.programme_id as "programmeId"
from movie_channel_state state
join movie_rotation turn on turn.channel_id = state.channel_id and turn.cycle = state.cycle
where state.channel_id = :channel_id
order by turn.position
