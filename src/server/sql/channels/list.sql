select id, household_id as "householdId", case channel_type when 'tv' then 'tv' else 'movie' end as type, name,
  legacy_key is not null as "isDefault"
from channels
where household_id = :household_id
order by channel_type = 'movie', created_at, id
