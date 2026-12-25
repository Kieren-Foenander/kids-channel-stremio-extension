select torbox_token_ciphertext as ciphertext, torbox_token_iv as iv, torbox_token_updated_at as "updatedAt"
from households where id = :id
