select min(coalesce(next_attempt_at, updated_at)) as "nextAttemptAt"
from tv_preparation_items
where run_id = :run_id and status not in ('ready', 'unavailable', 'cancelled')
