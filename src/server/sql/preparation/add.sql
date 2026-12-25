insert into tv_preparation_runs (id, household_id, status, requested_count, deadline_at, created_at, updated_at)
values (:id, :household_id, 'queued', :count, :deadline_at, :now, :now)
