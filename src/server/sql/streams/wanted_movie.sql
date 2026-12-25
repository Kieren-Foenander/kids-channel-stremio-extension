select id as "programmeId", title, release_info as "releaseInfo"
from approved_programmes
where household_id = :household_id and content_type = 'movie' and imdb_id = :imdb_id
