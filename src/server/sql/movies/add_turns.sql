insert into movie_rotation (household_id, channel_id, cycle, position, programme_id)
select :household_id, :channel_id, :cycle, turn.position, turn.programme_id
from :turns::rows(position integer not null, programme_id text not null) as turn
where true
on conflict (channel_id, cycle, position) do nothing
