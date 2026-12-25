select assignment.next_video_id as "videoId"
from channel_assignments assignment
join approved_programmes programme on programme.id = assignment.programme_id
join canonical_show_episodes episode on episode.show_imdb_id = programme.imdb_id and episode.video_id = :video_id
where assignment.channel_id = :channel_id and assignment.programme_id = :programme_id
