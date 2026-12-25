-- Drop verified zero-scan, redundant non-constraint indexes on submit hot tables
-- (attempts and results) based on pg_stat_user_indexes audit on 2026-12-19.
--
-- Keeps all UNIQUE/PK constraint indexes (attempts_public_id_uuid_unique,
-- results_public_id_unique, results_public_id_uuid_unique) and operational
-- indexes (idx_attempts_inprogress_heartbeat, idx_attempts_test_revision_id).

SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS public.idx_results_answers_gin;
DROP INDEX IF EXISTS public.idx_results_user_id;
DROP INDEX IF EXISTS public.idx_results_is_deleted;
DROP INDEX IF EXISTS public.idx_results_deleted_at;

DROP INDEX IF EXISTS public.idx_attempts_score;
DROP INDEX IF EXISTS public.idx_attempts_user_submitted;
DROP INDEX IF EXISTS public.idx_attempts_is_active;
DROP INDEX IF EXISTS public.idx_attempts_is_deleted;
