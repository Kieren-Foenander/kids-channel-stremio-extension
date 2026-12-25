update stream_selections set
  file_id = :file_id, filename = :filename, download_pending = :is_pending, last_progress = :progress,
  last_progress_at = :progress_at, stale_at = :stale_at
where household_id = :household_id and content_type = :type and video_id = :video_id and torrent_id = :torrent_id
