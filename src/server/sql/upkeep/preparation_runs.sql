delete from tv_preparation_runs
where status not in ('queued', 'running') and id in (
  select ranked.id from (
    select id, row_number() over (partition by household_id order by created_at desc, id desc) as place
    from tv_preparation_runs
  ) ranked
  where ranked.place > 10
)
