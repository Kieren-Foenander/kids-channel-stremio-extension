update households set
  torbox_token_ciphertext = :ciphertext::nullable(text),
  torbox_token_iv = :iv::nullable(text),
  torbox_token_updated_at = :updated_at::nullable(text)
where id = :id
