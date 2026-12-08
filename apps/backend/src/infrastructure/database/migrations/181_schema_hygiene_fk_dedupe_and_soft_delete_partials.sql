-- Migration 181: schema hygiene pass
-- ---------------------------------------------------------------------------
-- Scope (verified read-only against the live schema on 2026-12-07):
--   1. Duplicate indexes
--   2. Duplicate / conflicting foreign keys
--   3. Soft-delete-aware partial unique indexes
--
-- Safety rules honoured here:
--   * every DROP uses IF EXISTS and every statement is documented;
--   * no table, column, row, data type or CHECK constraint is touched;
--   * no foreign key is removed unless a second FK on the same column keeps
--     the relationship intact;
--   * the file is re-runnable (idempotent drops, IF NOT EXISTS creates).
-- It deliberately has no BEGIN/COMMIT: the migration runner wraps it in one
-- transaction, so every statement applies atomically.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

-- ===========================================================================
-- 1. DUPLICATE INDEXES
-- ===========================================================================
-- Migration 160 (160_drop_redundant_duplicate_indexes.sql) already removed the
-- 28 duplicate index groups identified earlier. A live re-check finds 0 exact
-- duplicates left (same table, column list, predicate, access method and
-- uniqueness). Three ordering-only duplicates remain: each plain btree
-- duplicates a unique btree over the same column list. A btree can scan
-- backwards, so the unique index serves the same equality lookups and the
-- DESC ordering. Keep the unique (constraint-backed) index in every case.

-- user_sessions.session_id: plain duplicate of user_sessions_session_id_key.
DROP INDEX IF EXISTS public.idx_us_session_id;
-- passage_versions: (passage_id, version_number DESC) vs the unique
-- (passage_id, version_number) constraint index.
DROP INDEX IF EXISTS public.passage_versions_passage_idx;
-- test_revisions: (test_id, version_number DESC) vs the unique
-- (test_id, version_number) constraint index.
DROP INDEX IF EXISTS public.test_revisions_test_idx;

-- ===========================================================================
-- 2. DUPLICATE / CONFLICTING FOREIGN KEYS
-- ===========================================================================
-- Each drop below removes a second FK on a column that keeps an equivalent or
-- stronger FK, so no column is left without a foreign key.

-- --- 2a. Pure duplicates ---------------------------------------------------
-- Same parent table, same ON UPDATE/ON DELETE action, same match type, both
-- VALIDATED. Keep the canonical PostgreSQL-generated <table>_<column>_fkey
-- name and drop the hand-named copy.

-- community_comments.user_id -> users(id) ON DELETE SET NULL
ALTER TABLE public.community_comments DROP CONSTRAINT IF EXISTS fk_community_comments_user;
-- enrollments.series_id -> test_series(id) ON DELETE CASCADE
ALTER TABLE public.enrollments DROP CONSTRAINT IF EXISTS fk_enrollments_series;
-- question_tag_map.tag_id -> tags(id) ON DELETE CASCADE
ALTER TABLE public.question_tag_map DROP CONSTRAINT IF EXISTS fk_question_tag_map_tag;
-- quizzes.created_by -> users(id) ON DELETE SET NULL
ALTER TABLE public.quizzes DROP CONSTRAINT IF EXISTS quizzes_user_fk;
-- revision_queue.question_id -> questions(id) ON DELETE CASCADE
ALTER TABLE public.revision_queue DROP CONSTRAINT IF EXISTS fk_revision_queue_question;
-- testimonials.user_id -> users(id) ON DELETE SET NULL
ALTER TABLE public.testimonials DROP CONSTRAINT IF EXISTS testimonials_user_fk;
-- tests.stage_id -> stages(id) ON DELETE SET NULL
ALTER TABLE public.tests DROP CONSTRAINT IF EXISTS tests_stage_fk;
-- wrong_questions.question_id -> questions(id) ON DELETE CASCADE
ALTER TABLE public.wrong_questions DROP CONSTRAINT IF EXISTS fk_wrong_questions_question;
-- wrong_questions.source_attempt_id -> attempts(id) ON DELETE CASCADE
ALTER TABLE public.wrong_questions DROP CONSTRAINT IF EXISTS fk_wrong_questions_attempt;

-- --- 2b. Conflicting actions ------------------------------------------------
-- Both FKs point at the same parent and column but differ in ON DELETE:
-- one is SET NULL (kept) and one is the default NO ACTION (dropped).
-- Decision: keep ON DELETE SET NULL. When both exist, SET NULL fires first and
-- the NO ACTION check then sees a NULL reference and passes, so SET NULL is
-- the action that currently governs deletes; dropping the NO ACTION duplicate
-- is behaviour-neutral, while keeping it and dropping SET NULL would make
-- parent deletes start failing. The columns are nullable (verified), so
-- SET NULL is valid, and it is the more specific, deliberately named
-- (*_exam_fk) definition.

-- banners.exam_id -> exams(id)
ALTER TABLE public.banners DROP CONSTRAINT IF EXISTS banners_exam_id_fkey;
-- exam_static_content.exam_id -> exams(id)
ALTER TABLE public.exam_static_content DROP CONSTRAINT IF EXISTS exam_static_content_exam_id_fkey;
-- page_content.exam_id -> exams(id)
ALTER TABLE public.page_content DROP CONSTRAINT IF EXISTS page_content_exam_id_fkey;
-- tag_configs.exam_id -> exams(id)
ALTER TABLE public.tag_configs DROP CONSTRAINT IF EXISTS tag_configs_exam_id_fkey;

-- ===========================================================================
-- 3. SOFT-DELETE-AWARE PARTIAL UNIQUE INDEXES
-- ===========================================================================
-- Convert global unique indexes on soft-deletable tables into partial unique
-- indexes scoped to active rows, so a natural key can be reused after the old
-- row is soft-deleted. Same name kept in every case.
--
-- Selection rule: human-facing natural keys that users re-enter when they
-- recreate content (slugs, names, codes, invite/room codes, content links).
-- Deliberately NOT converted:
--   * surrogate identifiers (public_id, public_id_uuid, session_id): lookups
--     must keep working for soft-deleted rows;
--   * indexes used as ON CONFLICT arbiters by application code
--     (app_settings.key, csrf_tokens.auth_token_hash, daily_quizzes.quiz_date,
--     subscription_plans.plan_id, attempt_events.event_uuid): PostgreSQL cannot
--     infer a partial index without a matching ON CONFLICT ... WHERE clause,
--     and changing that code is outside this migration's territory;
--   * referrals.referral_code: an attribution key must never be reused.
--
-- Pre-check on the live DB (2026-12-07): every entry below has zero duplicate
-- active keys (NULL-aware, matching unique-index semantics) and no FK depends
-- on the unique constraint, so the CREATE statements cannot fail on data.
-- is_deleted has no NULL values in these tables; the predicate is exactly
-- `is_deleted = false` as specified.

-- 3.1 achievement_definitions.code
ALTER TABLE public.achievement_definitions DROP CONSTRAINT IF EXISTS achievement_definitions_code_key;
DROP INDEX IF EXISTS public.achievement_definitions_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS achievement_definitions_code_key
  ON public.achievement_definitions (code) WHERE is_deleted = false;

-- 3.2 exam_rooms.room_code
ALTER TABLE public.exam_rooms DROP CONSTRAINT IF EXISTS exam_rooms_room_code_key;
DROP INDEX IF EXISTS public.exam_rooms_room_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS exam_rooms_room_code_key
  ON public.exam_rooms (room_code) WHERE is_deleted = false;

-- 3.3 stages.slug
ALTER TABLE public.stages DROP CONSTRAINT IF EXISTS stages_slug_key;
DROP INDEX IF EXISTS public.stages_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS stages_slug_key
  ON public.stages (slug) WHERE is_deleted = false;

-- 3.4 study_groups.invite_code
ALTER TABLE public.study_groups DROP CONSTRAINT IF EXISTS study_groups_invite_code_key;
DROP INDEX IF EXISTS public.study_groups_invite_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS study_groups_invite_code_key
  ON public.study_groups (invite_code) WHERE is_deleted = false;

-- 3.5 subjects.name
ALTER TABLE public.subjects DROP CONSTRAINT IF EXISTS subjects_name_key;
DROP INDEX IF EXISTS public.subjects_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS subjects_name_key
  ON public.subjects (name) WHERE is_deleted = false;

-- 3.6 tag_configs.slug
ALTER TABLE public.tag_configs DROP CONSTRAINT IF EXISTS tag_configs_slug_key;
DROP INDEX IF EXISTS public.tag_configs_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS tag_configs_slug_key
  ON public.tag_configs (slug) WHERE is_deleted = false;

-- 3.7 tags.name
ALTER TABLE public.tags DROP CONSTRAINT IF EXISTS tags_name_key;
DROP INDEX IF EXISTS public.tags_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS tags_name_key
  ON public.tags (name) WHERE is_deleted = false;

-- 3.8 tags.slug
ALTER TABLE public.tags DROP CONSTRAINT IF EXISTS tags_slug_key;
DROP INDEX IF EXISTS public.tags_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS tags_slug_key
  ON public.tags (slug) WHERE is_deleted = false;

-- 3.9 test_categories.slug
ALTER TABLE public.test_categories DROP CONSTRAINT IF EXISTS test_categories_slug_key;
DROP INDEX IF EXISTS public.test_categories_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS test_categories_slug_key
  ON public.test_categories (slug) WHERE is_deleted = false;

-- 3.10 subject_chapters (slug, unit_id) - chapters_unique_slug
ALTER TABLE public.subject_chapters DROP CONSTRAINT IF EXISTS chapters_unique_slug;
DROP INDEX IF EXISTS public.chapters_unique_slug;
CREATE UNIQUE INDEX IF NOT EXISTS chapters_unique_slug
  ON public.subject_chapters (slug, unit_id) WHERE is_deleted = false;

-- 3.11 subject_chapters (study_material_id, slug) - chapters_study_material_id_slug_key
ALTER TABLE public.subject_chapters DROP CONSTRAINT IF EXISTS chapters_study_material_id_slug_key;
DROP INDEX IF EXISTS public.chapters_study_material_id_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS chapters_study_material_id_slug_key
  ON public.subject_chapters (study_material_id, slug) WHERE is_deleted = false;

-- 3.12 subject_pdfs (study_material_id, slug)
ALTER TABLE public.subject_pdfs DROP CONSTRAINT IF EXISTS subject_pdfs_study_material_id_slug_key;
DROP INDEX IF EXISTS public.subject_pdfs_study_material_id_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS subject_pdfs_study_material_id_slug_key
  ON public.subject_pdfs (study_material_id, slug) WHERE is_deleted = false;

-- 3.13 subject_videos (study_material_id, slug)
ALTER TABLE public.subject_videos DROP CONSTRAINT IF EXISTS subject_videos_study_material_id_slug_key;
DROP INDEX IF EXISTS public.subject_videos_study_material_id_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS subject_videos_study_material_id_slug_key
  ON public.subject_videos (study_material_id, slug) WHERE is_deleted = false;

-- 3.14 topic_tests (study_material_id, test_id)
ALTER TABLE public.topic_tests DROP CONSTRAINT IF EXISTS topic_tests_study_material_id_test_id_key;
DROP INDEX IF EXISTS public.topic_tests_study_material_id_test_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS topic_tests_study_material_id_test_id_key
  ON public.topic_tests (study_material_id, test_id) WHERE is_deleted = false;