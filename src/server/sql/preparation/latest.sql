select id, status, deadline_at as "deadlineAt", completed_at as "completedAt"
from tv_preparation_runs
where household_id = :household_id
order by created_at desc
limit 1
