update tv_preparation_items set status = :status, message = :message, updated_at = :now
where run_id = :run_id and status not in ('ready', 'unavailable', 'cancelled')
