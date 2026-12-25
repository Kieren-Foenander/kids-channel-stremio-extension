select programme.id, programme.imdb_id as "imdbId", case programme.content_type when 'show' then 'show' else 'movie' end as type,
  coalesce(show.title, programme.title) as title,
  coalesce(show.poster, programme.poster) as poster,
  coalesce(show.release_info, programme.release_info) as "releaseInfo",
  coalesce(show.imdb_rating, programme.imdb_rating) as "imdbRating",
  (select group_concat(genre.value, ', ') from json_each(coalesce(show.genres_json, programme.genres_json)) genre where genre.key < 2) as genres
from approved_programmes programme
left join canonical_shows show on programme.content_type = 'show' and show.imdb_id = programme.imdb_id
where programme.household_id = :household_id
  and exists (select 1 from channel_assignments assignment where assignment.programme_id = programme.id)
order by programme.approved_at, title
