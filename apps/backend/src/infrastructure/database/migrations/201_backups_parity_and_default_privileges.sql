-- Migration 201: Backups column parity + guarded default privileges for trstprep_app
-- ---------------------------------------------------------------------------
-- 1. Ensures public.backups carries the full metadata column set defined in
--    migration 111 when environments originated from bootstrap/02_tables_01.sql
--    (which omitted file_name, format, file_size, error, completed_at).
-- 2. Re-asserts ALTER DEFAULT PRIVILEGES for trstprep_app matching migration 147,
--    guarded by pg_roles existence check so it is safe on bare databases.
--
-- Strictly additive & idempotent. Safe to re-run.
SET lock_timeout = '5s';

DO $$
BEGIN
  IF to_regclass('public.backups') IS NOT NULL THEN
    ALTER TABLE public.backups ADD COLUMN IF NOT EXISTS file_name VARCHAR(500);
    ALTER TABLE public.backups ADD COLUMN IF NOT EXISTS format VARCHAR(50);
    ALTER TABLE public.backups ADD COLUMN IF NOT EXISTS file_size BIGINT;
    ALTER TABLE public.backups ADD COLUMN IF NOT EXISTS error TEXT;
    ALTER TABLE public.backups ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
  ELSE
    RAISE NOTICE '201: table public.backups does not exist — skipping column parity';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO trstprep_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT USAGE, UPDATE ON SEQUENCES TO trstprep_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT EXECUTE ON FUNCTIONS TO trstprep_app;
  ELSE
    RAISE NOTICE '201: role trstprep_app does not exist — skipping default privileges';
  END IF;
END $$;

RESET lock_timeout;
