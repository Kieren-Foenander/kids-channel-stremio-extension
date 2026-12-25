insert into approved_programmes (
  id, household_id, imdb_id, content_type, title, description, poster, background, release_info, genres_json,
  imdb_rating, approved_at
) values (
  :id, :household_id, :imdb_id, :type, :title, :description, :poster, :background, :release_info, :genres,
  :imdb_rating, :now
)
