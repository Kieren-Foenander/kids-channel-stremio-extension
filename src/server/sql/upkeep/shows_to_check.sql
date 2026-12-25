-- The shows on a Channel that Cinemeta was asked about longest ago, or never.
select show.imdb_id as "imdbId"
from canonical_shows show
where (show.episodes_checked_at is null or show.episodes_checked_at < :before)
  and exists (
    select 1 from approved_programmes programme
    join channel_assignments assignment on assignment.programme_id = programme.id
    where programme.imdb_id = show.imdb_id and programme.content_type = 'show'
  )
order by show.episodes_checked_at
limit :limit
