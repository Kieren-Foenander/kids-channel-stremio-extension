update tv_preparation_items set
  status = :status, attempts = attempts + 1, message = :message, next_attempt_at = :next_attempt_at, updated_at = :now
where run_id = :run_id and channel_id = :channel_id and position = :position
  and exists (select 1 from tv_preparation_runs run where run.id = :run_id and run.status in ('queued', 'running'))
