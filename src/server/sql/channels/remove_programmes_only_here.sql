delete from approved_programmes
where id in (select programme_id from channel_assignments where channel_id = :channel_id)
  and not exists (
    select 1 from channel_assignments other
    where other.programme_id = approved_programmes.id and other.channel_id <> :channel_id
  )
