delete from stream_candidate_failures where retry_at <= :now
