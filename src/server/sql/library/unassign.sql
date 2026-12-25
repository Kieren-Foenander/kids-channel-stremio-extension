delete from channel_assignments
where programme_id = :programme_id and channel_id in (select value from json_each(:channel_ids::json))
