insert into movie_playback_history (id, household_id, channel_id, programme_id, imdb_id, title, cycle, position, played_at)
select :id, programme.household_id, :channel_id, programme.id, programme.imdb_id, programme.title, :cycle, :position, :now
from approved_programmes programme where programme.id = :programme_id
