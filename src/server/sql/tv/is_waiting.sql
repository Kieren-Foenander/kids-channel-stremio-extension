-- Whether the episode is of a show on this Channel that had no source for one of its episodes a moment ago.
select 1 as found
from unavailable_episodes unavailable
join approved_programmes programme on programme.id = unavailable.programme_id
join channel_assignments assignment on assignment.programme_id = programme.id and assignment.channel_id = :channel_id
join canonical_show_episodes episode on episode.show_imdb_id = programme.imdb_id and episode.video_id = :video_id
where unavailable.household_id = :household_id and unavailable.retry_at > :now
limit 1
