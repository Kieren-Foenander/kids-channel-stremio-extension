update tv_preparation_runs set status = :status, failure_reason = :reason, completed_at = :now, updated_at = :now
where id = :id and status in ('queued', 'running')
