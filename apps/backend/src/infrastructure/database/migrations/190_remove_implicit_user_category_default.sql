-- Reservation category is optional user-provided information. Do not
-- relabel historical UR rows: old defaults and genuine selections are
-- indistinguishable in the original schema.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.users ALTER COLUMN category DROP DEFAULT;
