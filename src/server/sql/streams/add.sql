-- The first of two requests to choose a stream keeps its choice. A season pack holds the streams of
-- several episodes, and is ours to delete if it was added for any of them.
insert into stream_selections (
  household_id, content_type, video_id, programme_id, torrent_id, info_hash, file_id, filename, quality, seeders,
  selected_at, stale_at, download_pending, last_progress, last_progress_at, torrent_added
) values (
  :household_id, :type, :video_id, :programme_id, :torrent_id, :info_hash, :file_id, :filename, :quality, :seeders,
  :now, :stale_at, :is_pending, :progress, :now,
  max(:was_added::integer, exists (
    select 1 from stream_selections other
    where other.household_id = :household_id and other.torrent_id = :torrent_id and other.torrent_added = 1
  ))
)
on conflict (household_id, content_type, video_id) do nothing
