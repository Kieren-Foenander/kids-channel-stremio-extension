insert into tv_advancement_history (
  id, household_id, channel_id, from_position, target_position, previous_programme_id, previous_video_id,
  target_programme_id, target_video_id, progress_before_json, progress_after_json, advanced_at
) values (
  :id, :household_id, :channel_id, :from_position, :target_position, :previous_programme_id, :previous_video_id,
  :target_programme_id, :target_video_id, :progress_before, :progress_after, :now
)
