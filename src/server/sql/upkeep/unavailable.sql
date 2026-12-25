-- An episode stays put off until it plays or, when nobody has tried it for a day, until this.
delete from unavailable_episodes where unavailable_at <= :day_ago
