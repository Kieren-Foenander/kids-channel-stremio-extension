select cycle, current_position as position, selection_seed as seed, revision, finishes_at as "finishesAt"
from movie_channel_state where channel_id = :channel_id
