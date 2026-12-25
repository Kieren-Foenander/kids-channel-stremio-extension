select assignment.programme_id as "programmeId"
from channel_assignments assignment
where assignment.channel_id = :channel_id
order by assignment.created_at, assignment.programme_id
