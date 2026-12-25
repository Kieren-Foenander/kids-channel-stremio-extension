select id, deadline_at as "deadlineAt" from tv_preparation_runs
where household_id = :household_id and status in ('queued', 'running')
order by created_at desc
limit 1
