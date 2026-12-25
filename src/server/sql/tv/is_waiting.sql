-- Whether the show the episode is of has another one put off as its next on this Channel, or the episode itself
-- was put off a moment ago.
select 1 as found
from unavailable_episodes unavailable
join approved_programmes programme on programme.id = unavailable.programme_id
join channel_assignments assignment on assignment.programme_id = programme.id and assignment.channel_id = :channel_id
  and assignment.next_video_id = unavailable.video_id
join canonical_show_episodes episode on episode.show_imdb_id = programme.imdb_id and episode.video_id = :video_id
where unavailable.household_id = :household_id and (unavailable.video_id <> :video_id or unavailable.retry_at > :now)
limit 1
