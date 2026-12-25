-- What the Channel plays, and which of it would leave the Approved Library with the Channel.
select programme.id, case programme.content_type when 'show' then 'show' else 'movie' end as type, coalesce(show.title, programme.title) as title,
  not exists (
    select 1 from channel_assignments other
    where other.programme_id = programme.id and other.channel_id <> assignment.channel_id
  ) as "isOnlyHere"
from channel_assignments assignment
join approved_programmes programme on programme.id = assignment.programme_id
left join canonical_shows show on programme.content_type = 'show' and show.imdb_id = programme.imdb_id
where assignment.channel_id = :channel_id
order by assignment.created_at, programme.id
