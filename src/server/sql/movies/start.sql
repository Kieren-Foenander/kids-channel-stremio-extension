-- A seek or a resume asks for the movie again, so the first start is the one that counts.
update movie_channel_state set finishes_at = :finishes_at
where channel_id = :channel_id and cycle = :cycle and current_position = :position and finishes_at is null
