-- At random, so accounts that refuse us do not keep the others waiting.
select household_id as "householdId", case content_type when 'series' then 'series' else 'movie' end as type,
  video_id as "videoId", torrent_id as "torrentId", stale_at as "staleAt"
from stream_selections
where torrent_added = 1 and stale_at <= :before
order by random()
limit :limit
