-- Randomized phone ciphertext cannot be compared for equality. Add a keyed
-- lookup only for verified phone identities; keep legacy aliases during rollout.
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, extensions, public;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS phone_lookup text,
  ADD COLUMN IF NOT EXISTS phone_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auth_type text,
  ADD COLUMN IF NOT EXISTS last_login timestamptz;

WITH verified_numbers AS (
  SELECT id, btrim(COALESCE(NULLIF(to_jsonb(users)->>'phone', ''), NULLIF(mobile, ''), public.decrypt_pii(phone_enc))) AS number
  FROM public.users
  WHERE phone_verified IS TRUE AND NOT COALESCE(is_deleted, false)
), unique_numbers AS (
  SELECT min(id) AS id, number
  FROM verified_numbers
  WHERE number ~ '^[0-9]{10}$'
  GROUP BY number HAVING count(*) = 1
), key_config AS (
  SELECT CASE
    WHEN raw_key LIKE 'dev-fallback%' THEN 'trstprep-dev-encryption-key-for-local-testing-32-chars'
    ELSE raw_key END AS key
  FROM (SELECT current_setting('app.pgcrypto_key', true) AS raw_key) AS config
)
UPDATE public.users u
SET phone_lookup = encode(hmac(convert_to('trstprep:phone:v1:' || n.number, 'UTF8'),
                               digest(convert_to(k.key, 'UTF8'), 'sha256'), 'sha256'), 'hex')
FROM unique_numbers n, key_config k
WHERE u.id = n.id AND u.phone_lookup IS NULL AND length(k.key) >= 16;

CREATE UNIQUE INDEX IF NOT EXISTS users_verified_phone_lookup_unique
  ON public.users (phone_lookup)
  WHERE phone_lookup IS NOT NULL AND NOT COALESCE(is_deleted, false);
