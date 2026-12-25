select programme.id, programme.household_id as "householdId", programme.imdb_id as "imdbId", case programme.content_type when 'show' then 'show' else 'movie' end as type,
  coalesce(show.title, programme.title) as title
from approved_programmes programme
left join canonical_shows show on programme.content_type = 'show' and show.imdb_id = programme.imdb_id
where programme.id = :id and programme.household_id = :household_id
