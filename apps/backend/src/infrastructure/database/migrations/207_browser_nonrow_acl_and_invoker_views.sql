-- Browser-facing roles must never have non-row mutation/maintenance rights
-- on application relations. The reviewed checkpoint grants broad privileges;
-- 205 addressed only its three adaptive/search tables. Preserve row-level
-- ACLs/RLS, backend runtime and service_role grants, and provider-managed
-- schemas. Also restore intended historical security_invoker compatibility
-- view semantics (056a/050); checkpoint extraction omitted view reloptions.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  app_relations constant text[] := ARRAY[
    'achievement_definitions', 'achievements', 'activity_logs', 'affiliates', 'ai_api_usage',
    'ai_conversations', 'ai_generation_logs', 'ai_logs', 'ai_messages', 'app_settings',
    'assessment_revision_artifacts', 'assets', 'attempt_answers', 'attempt_events', 'attempt_passage_snapshots',
    'attempt_question_snapshots', 'attempt_rank_snapshots', 'attempt_section_scores', 'attempts', 'audit_logs',
    'backups', 'banners', 'blogs', 'bookmarks', 'ca_quiz_attempts',
    'ca_quizzes', 'catalog_quiz_attempts', 'category_templates', 'certificates', 'coming_soon_features',
    'community_comments', 'community_votes', 'concepts', 'content_moderation_queue', 'coupons',
    'csrf_tokens', 'current_affairs', 'daily_quiz_attempts', 'daily_quiz_questions', 'daily_quizzes',
    'dead_letter_jobs', 'discussion_replies', 'discussion_votes', 'discussions', 'document_chunks',
    'doubt_replies', 'doubts', 'email_templates', 'embeddings', 'enrollments',
    'exam_categories', 'exam_cutoffs', 'exam_info', 'exam_pattern_profiles', 'exam_rooms',
    'exam_seasons', 'exam_static_content', 'exam_updates', 'exam_yearly_data', 'exams',
    'faqs', 'fundamental_drill_sessions', 'fundamental_skill_drills', 'group_messages', 'group_post_comments',
    'group_post_likes', 'group_posts', 'import_logs', 'kb_block_links', 'kb_blocks',
    'kb_documents', 'kb_gaps', 'kb_revisions', 'knowledge_vault_items', 'leaderboard_entries',
    'leaderboard_snapshots', 'leaderboards', 'learner_mistake_vault', 'learner_recommendation_feedback', 'learner_recommendations',
    'learner_study_health', 'learner_topic_mastery', 'live_tests', 'login_attempts', 'media',
    'messages', 'migration_progress', 'navigation_config', 'navigation_menu', 'nodes',
    'normalization_runs', 'notification_preferences', 'notifications', 'official_question_occurrence_revisions', 'official_question_occurrences',
    'outbox_events', 'page_content', 'passage_blanks', 'passage_versions', 'passages',
    'payments', 'permissions', 'platform_stats', 'practice_ai_cache', 'practice_answers',
    'practice_approach_votes', 'practice_daily_sets', 'practice_sessions', 'practice_streaks', 'pro_passes',
    'promotions', 'prompt_templates', 'pyp_attempts', 'pyp_papers', 'question_approaches',
    'question_assets', 'question_attempts', 'question_bookmarks', 'question_explanations_v2', 'question_families',
    'question_learning_telemetry', 'question_notes', 'question_options', 'question_patterns', 'question_reports',
    'question_search_index', 'question_study_links', 'question_tag_map', 'question_templates', 'question_variants',
    'question_versions', 'questions', 'quick_access', 'quiz_questions', 'quizzes',
    'referrals', 'results', 'revision_queue', 'role_permissions', 'roles',
    'schema_migrations', 'schema_migrations_metadata', 'section_aliases', 'series_stage_categories', 'stage_config_versions',
    'stage_syllabi', 'stages', 'study_group_members', 'study_group_messages', 'study_groups',
    'study_material_stats', 'study_materials', 'study_progress', 'study_streaks', 'subject_chapters',
    'subject_parts', 'subject_pdfs', 'subject_relations', 'subject_subtopics', 'subject_topics',
    'subject_units', 'subject_videos', 'subjects', 'subscription_features', 'subscription_plans',
    'subscriptions', 'subtopics', 'tag_configs', 'tags', 'test_attempts',
    'test_categories', 'test_category_series', 'test_id_remap_backup', 'test_questions', 'test_revisions',
    'test_sections', 'test_series', 'test_state_machine', 'test_templates', 'testimonials',
    'tests', 'topic_analytics', 'topic_resources', 'topic_tests', 'transactions',
    'two_factor_secrets', 'ui_tag_configs', 'user_achievements', 'user_activity_events', 'user_answers',
    'user_fundamental_mastery', 'user_history_archive', 'user_node_skill', 'user_recommendations', 'user_roles',
    'user_sessions', 'user_streak_freeze_usage', 'user_topic_performance', 'user_topic_stats', 'users',
    'v_group_messages', 'v_user_topic_performance', 'video_progress', 'video_progress_session_totals', 'webhook_events',
    'wrong_questions'
  ];
  rel record;
  remaining text;
BEGIN
  -- Explicit application relation inventory: checkpoint 182 plus known
  -- app-created forward/historical objects. Excludes arbitrary provider
  -- relations even if they are located in public.
  FOR rel IN
    SELECT c.oid, c.relname
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY(app_relations)
      AND c.relkind IN ('r','p','v','m','f')
      AND (
        pg_catalog.has_table_privilege('anon',c.oid,'TRUNCATE,TRIGGER,MAINTAIN')
        OR pg_catalog.has_table_privilege('authenticated',c.oid,'TRUNCATE,TRIGGER,MAINTAIN')
      )
    ORDER BY c.relname
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE TRUNCATE, TRIGGER, MAINTAIN ON TABLE public.%I FROM anon, authenticated',
      rel.relname
    );
  END LOOP;

  -- Fail closed if effective access persists via an inherited/public grant
  -- or a provider grantor that the migration owner cannot revoke.
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO remaining
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname=ANY(app_relations)
    AND c.relkind IN ('r','p','v','m','f')
    AND (
      pg_catalog.has_table_privilege('anon',c.oid,'TRUNCATE,TRIGGER,MAINTAIN')
      OR pg_catalog.has_table_privilege('authenticated',c.oid,'TRUNCATE,TRIGGER,MAINTAIN')
    );
  IF remaining IS NOT NULL THEN
    RAISE EXCEPTION 'Browser nonrow privileges still present on application relations: %', remaining;
  END IF;

  -- Some historical compatibility relations are tables in the reviewed
  -- checkpoint, so alter only actual views and retain all columns/ACLs.
  FOR rel IN
    SELECT c.relname FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='v'
      AND c.relname=ANY(ARRAY[
        'ai_logs','study_material_stats','v_group_messages',
        'v_user_topic_performance','test_attempts'
      ])
  LOOP
    EXECUTE pg_catalog.format('ALTER VIEW public.%I SET (security_invoker=true)',rel.relname);
  END LOOP;
END;
$migration$;

-- Narrow future per-schema defaults for the application migration owner.
-- Do not change global defaults or any other provider/schema owner.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, MAINTAIN ON TABLES FROM anon, authenticated;

COMMIT;
