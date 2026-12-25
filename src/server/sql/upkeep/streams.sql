-- A stream whose torrent we added goes when that torrent is deleted from TorBox (expired_streams.sql).
-- One that could not be deleted is given up on after a week.
delete from stream_selections where stale_at <= :now and (torrent_added = 0 or stale_at <= :week_ago)
