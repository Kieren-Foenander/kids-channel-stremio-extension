select household_id as "householdId", case content_type when 'series' then 'series' else 'movie' end as type,
  video_id as "videoId", programme_id as "programmeId", torrent_id as "torrentId", info_hash as "infoHash",
  file_id as "fileId", filename, quality, selected_at as "selectedAt", stale_at as "staleAt",
  download_pending = 1 as "isPending", last_progress as progress, last_progress_at as "progressAt",
  torrent_added = 1 as "wasAdded"
from stream_selections
where household_id = :household_id and content_type = :type and video_id = :video_id
