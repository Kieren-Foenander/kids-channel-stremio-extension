delete from movie_channel_state where channel_id = :channel_id and revision = :revision and selection_seed = :seed
returning channel_id
