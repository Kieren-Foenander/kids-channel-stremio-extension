insert into stream_candidate_failures (
  household_id, content_type, video_id, programme_id, info_hash, reason, failed_at, retry_at
) values (:household_id, :type, :video_id, :programme_id, :info_hash, :reason, :now, :retry_at)
on conflict (household_id, content_type, video_id, info_hash) do update set
  reason = excluded.reason, failed_at = excluded.failed_at, retry_at = excluded.retry_at
