select count(*) as ready from stream_selections
where household_id = :household_id and content_type = 'series' and download_pending = 0 and stale_at > :now
  and video_id in (select value from json_each(:video_ids::json))
