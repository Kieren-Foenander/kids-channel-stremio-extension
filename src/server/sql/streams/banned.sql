select info_hash as "infoHash" from stream_candidate_failures
where household_id = :household_id and content_type = :type and video_id = :video_id and retry_at > :now
