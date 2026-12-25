update channel_assignments set paused_at = :paused_at
where channel_id = :channel_id and programme_id = :programme_id
returning channel_id as "channelId"
