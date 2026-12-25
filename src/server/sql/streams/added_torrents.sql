select distinct torrent_id as "torrentId" from stream_selections
where household_id = :household_id and torrent_added = 1
order by torrent_id
limit 40
