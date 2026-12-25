-- Two Households share a show's episodes, so most are here already and only what changed is written.
insert into canonical_show_episodes (show_imdb_id, video_id, season, episode, title, released_at, overview)
select :imdb_id, episode.id, episode.season, episode.episode, episode.title, episode.released, episode.overview
from :episodes::rows(
  id text not null, season integer not null, episode integer not null, title text not null, released text not null,
  overview text
) as episode
where true
on conflict (show_imdb_id, video_id) do update set
  title = excluded.title, released_at = excluded.released_at, overview = excluded.overview
  where (title, released_at, overview) is not (excluded.title, excluded.released_at, excluded.overview)
on conflict (show_imdb_id, season, episode) do nothing
