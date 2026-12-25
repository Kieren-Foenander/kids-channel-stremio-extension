select current_position as position, selection_seed as seed, revision, changed_at as "changedAt" from channel_state where channel_id = :channel_id
