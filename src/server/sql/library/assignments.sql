select assignment.programme_id as "programmeId", channel.id as "channelId", channel.name as "channelName",
  assignment.paused_at is not null as "isPaused",
  assignment.programme_id is coalesce(slot.programme_id, turn.programme_id) as "isCurrent",
  episode.video_id as "nextVideoId", episode.season, episode.episode, episode.title as "episodeTitle"
from channels channel
join channel_assignments assignment on assignment.channel_id = channel.id
join approved_programmes programme on programme.id = assignment.programme_id
left join channel_state tv on tv.channel_id = channel.id
left join channel_schedule slot on slot.channel_id = tv.channel_id and slot.position = tv.current_position
left join movie_channel_state movie on movie.channel_id = channel.id
left join movie_rotation turn
  on turn.channel_id = movie.channel_id and turn.cycle = movie.cycle and turn.position = movie.current_position
left join canonical_show_episodes episode
  on programme.content_type = 'show' and episode.show_imdb_id = programme.imdb_id
    and episode.video_id = assignment.next_video_id
where channel.household_id = :household_id
  and (:programme_id::nullable(text) is null or assignment.programme_id = :programme_id::nullable(text))
order by channel.created_at, channel.id
