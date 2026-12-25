update tv_preparation_runs set status = 'running', started_at = :now, updated_at = :now
where id = :id and status = 'queued'
