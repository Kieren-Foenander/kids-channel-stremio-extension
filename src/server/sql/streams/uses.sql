-- How many streams use the torrent, and the latest of their dates.
select count(*) as uses, max(stale_at) as "staleAt" from stream_selections where household_id = :household_id and torrent_id = :torrent_id
