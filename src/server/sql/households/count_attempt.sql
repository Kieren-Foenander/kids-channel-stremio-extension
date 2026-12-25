insert into pin_attempts (household_id, origin_hash, failed_attempts, window_started_at)
values (:household_id, :origin, 1, :now)
on conflict (household_id, origin_hash) do update set
  failed_attempts = case when window_started_at <= :window_start::integer then 1 else failed_attempts + 1 end,
  window_started_at = case when window_started_at <= :window_start::integer then excluded.window_started_at else window_started_at end
returning failed_attempts as attempts, window_started_at as "windowStartedAt"
