-- Each show that can play on the Channel, with its next 20 episodes from Show Progress. A change of
-- progress about to be saved is passed in, and counts only where progress still is what it was read as.
select assignment.programme_id as "programmeId", (
  select json_group_array(next.video_id) from (
    select episode.video_id
    from canonical_show_episodes episode
    where episode.show_imdb_id = progress.show_imdb_id
      and (episode.season, episode.episode) >= (progress.season, progress.episode)
    order by episode.season, episode.episode
    limit 20
  ) next
) as "videoIds"
from channel_assignments assignment
join approved_programmes programme on programme.id = assignment.programme_id
left join :changes::rows(programme_id text not null, before text, after text not null) as change
  on change.programme_id = assignment.programme_id and change.before is assignment.next_video_id
join canonical_show_episodes progress
  on progress.show_imdb_id = programme.imdb_id and progress.video_id = coalesce(change.after, assignment.next_video_id)
where assignment.channel_id = :channel_id and programme.content_type = 'show' and assignment.paused_at is null
order by assignment.created_at, assignment.programme_id
