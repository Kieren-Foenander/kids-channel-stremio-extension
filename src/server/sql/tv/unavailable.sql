select video_id as "videoId" from unavailable_episodes where household_id = :household_id and retry_at > :now
