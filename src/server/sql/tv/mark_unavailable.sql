insert into unavailable_episodes (household_id, programme_id, video_id, unavailable_at, retry_at)
values (:household_id, :programme_id, :video_id, :now, :retry_at)
on conflict (household_id, video_id) do update set unavailable_at = excluded.unavailable_at, retry_at = excluded.retry_at
