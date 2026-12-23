-- Draft-stage migration 196: populate the existing canonical badge catalog.
-- No user achievements are awarded or changed here. Preserve configured,
-- inactive, and deleted definitions; codes are stable and already unique
-- among active/non-deleted rows. Run only after isolated migration/RLS tests.
BEGIN;
SET LOCAL lock_timeout = '5s';

WITH seed(code, title, description, icon, category, criteria, display_order) AS (
  VALUES
  ('first-test', 'First Steps', 'Complete your first test', '🎯', 'milestone', '{"type":"tests_completed","count":1}'::jsonb, 1),
  ('test-streak-7', 'Week Warrior', 'Complete tests for 7 consecutive days', '🔥', 'streak', '{"type":"day_streak","count":7}'::jsonb, 2),
  ('test-streak-30', 'Monthly Master', 'Complete tests for 30 consecutive days', '💪', 'streak', '{"type":"day_streak","count":30}'::jsonb, 3),
  ('tests-10', 'Dedicated Learner', 'Complete 10 tests', '📚', 'milestone', '{"type":"tests_completed","count":10}'::jsonb, 4),
  ('tests-50', 'Test Champion', 'Complete 50 tests', '🏆', 'milestone', '{"type":"tests_completed","count":50}'::jsonb, 5),
  ('tests-100', 'Century Club', 'Complete 100 tests', '💯', 'milestone', '{"type":"tests_completed","count":100}'::jsonb, 6),
  ('accuracy-90', 'Precision Master', 'Achieve 90% accuracy in a test', '🎯', 'performance', '{"type":"accuracy","count":90}'::jsonb, 7),
  ('accuracy-100', 'Perfect Score', 'Achieve 100% accuracy in a test', '⭐', 'performance', '{"type":"accuracy","count":100}'::jsonb, 8),
  ('speed-demon', 'Speed Demon', 'Complete a test with 2+ minutes remaining', '⚡', 'performance', '{"type":"time_remaining","count":120}'::jsonb, 9),
  ('night-owl', 'Night Owl', 'Complete a test between 10 PM and 6 AM', '🦉', 'special', '{"type":"night_test","count":1}'::jsonb, 10),
  ('early-bird', 'Early Bird', 'Complete a test before 8 AM', '🐦', 'special', '{"type":"early_test","count":1}'::jsonb, 11),
  ('comeback-kid', 'Comeback Kid', 'Improve your score by 20+ points', '📈', 'improvement', '{"type":"score_improvement","count":20}'::jsonb, 12),
  ('consistent-performer', 'Consistent Performer', 'Achieve at least 80% accuracy in 5 consecutive tests', '🎪', 'performance', '{"type":"consistent_high_scores","count":5}'::jsonb, 13),
  ('subject-expert-quant', 'Quant Expert', 'Complete 20 Quantitative Aptitude tests', '🔢', 'subject', '{"type":"subject_tests","subject":"Quantitative Aptitude","count":20}'::jsonb, 14),
  ('subject-expert-reasoning', 'Reasoning Expert', 'Complete 20 Reasoning tests', '🧩', 'subject', '{"type":"subject_tests","subject":"Reasoning","count":20}'::jsonb, 15),
  ('bookmark-collector', 'Collector', 'Save 50 bookmarks', '🔖', 'engagement', '{"type":"bookmarks","count":50}'::jsonb, 16)
)
INSERT INTO public.achievement_definitions
  (code, name, title, description, icon, category, criteria, points, display_order, is_active, is_deleted)
SELECT s.code, s.title, s.title, s.description, s.icon, s.category, s.criteria, 100, s.display_order, true, false
FROM seed s
WHERE NOT EXISTS (SELECT 1 FROM public.achievement_definitions d WHERE d.code = s.code)
ON CONFLICT DO NOTHING;

-- The server runtime role may read non-sensitive definition metadata and
-- claim only for its authenticated owner context. Direct browser roles gain
-- no mutation policies. Existing policies and awarded rows remain untouched.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='achievement_definitions' AND policyname='achievement_definitions_api_read') THEN
      CREATE POLICY achievement_definitions_api_read ON public.achievement_definitions
        FOR SELECT TO trstprep_app USING (true);
    END IF;
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='user_achievements' AND policyname='user_achievements_api_select_own') THEN
      CREATE POLICY user_achievements_api_select_own ON public.user_achievements
        FOR SELECT TO trstprep_app
        USING (user_id = (SELECT public.current_user_id_setting()) OR (SELECT public.current_is_admin()) = true);
    END IF;
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='user_achievements' AND policyname='user_achievements_api_insert_own') THEN
      CREATE POLICY user_achievements_api_insert_own ON public.user_achievements
        FOR INSERT TO trstprep_app
        WITH CHECK (
          user_id = (SELECT public.current_user_id_setting())
          AND is_active = true AND is_deleted = false
          AND EXISTS (
            SELECT 1 FROM public.achievement_definitions d
            WHERE d.id = achievement_id AND d.code = achievement_code
              AND d.is_active = true AND d.is_deleted = false
          )
        );
    END IF;
  END IF;
END $$;

COMMIT;
