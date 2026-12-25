-- Only the choice that was read, not one that has replaced it since.
delete from stream_selections
where household_id = :household_id and content_type = :type and video_id = :video_id
  and torrent_id = :torrent_id and stale_at = :stale_at
