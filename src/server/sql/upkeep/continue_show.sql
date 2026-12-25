update channel_assignments set next_video_id = :video_id
where next_video_id is null
  and programme_id in (select id from approved_programmes where imdb_id = :imdb_id and content_type = 'show')
