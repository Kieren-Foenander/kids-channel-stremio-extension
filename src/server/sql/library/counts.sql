-- With `filter (where …)` Reylo takes this for many rows.
select count(case when content_type = 'show' then 1 end) as shows, count(case when content_type = 'movie' then 1 end) as movies
from approved_programmes
where household_id = :household_id
  and exists (select 1 from channel_assignments assignment where assignment.programme_id = approved_programmes.id)
