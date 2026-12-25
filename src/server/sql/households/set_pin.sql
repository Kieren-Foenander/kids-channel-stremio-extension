update households set pin_salt = :pin_salt, pin_hash = :pin_hash, auth_version = auth_version + 1
where id = :id
returning auth_version as "authVersion"
