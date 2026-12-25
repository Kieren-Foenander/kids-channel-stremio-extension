-- The Channels that have played a show to its end.
select channel.id, channel.household_id as "householdId",
  case channel.channel_type when 'tv' then 'tv' else 'movie' end as type, channel.name,
  channel.legacy_key is not null as "isDefault"
from approved_programmes programme
join channel_assignments assignment on assignment.programme_id = programme.id and assignment.next_video_id is null
join channels channel on channel.id = assignment.channel_id
where programme.imdb_id = :imdb_id and programme.content_type = 'show'
