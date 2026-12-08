CREATE VIEW public.v_group_messages AS  SELECT study_group_messages.id,
    study_group_messages.group_id,
    study_group_messages.user_id,
    study_group_messages.user_name,
    study_group_messages.user_avatar,
    study_group_messages.content,
    study_group_messages.message_type,
    study_group_messages.reply_to_id,
    study_group_messages.is_edited,
    study_group_messages.is_deleted,
    study_group_messages.metadata,
    study_group_messages.is_active,
    study_group_messages.created_at,
    study_group_messages.updated_at
   FROM public.study_group_messages
UNION ALL
 SELECT gm.id,
    gm.group_id,
    gm.user_id,
    NULL::character varying AS user_name,
    NULL::character varying AS user_avatar,
    gm.content,
    gm.message_type,
    gm.reply_to AS reply_to_id,
    gm.is_edited,
    gm.is_deleted,
    '{}'::jsonb AS metadata,
    true AS is_active,
    gm.created_at,
    gm.updated_at
   FROM public.group_messages gm
  WHERE ((EXISTS ( SELECT 1
           FROM information_schema.tables
          WHERE ((tables.table_name)::name = 'group_messages'::name))) AND (NOT (EXISTS ( SELECT 1
           FROM public.study_group_messages sgm
          WHERE ((sgm.group_id = gm.group_id) AND (sgm.user_id = gm.user_id) AND (sgm.content = gm.content))))));
CREATE VIEW public.ai_logs AS  SELECT id,
    entity_type,
    entity_id,
    prompt,
    model,
    provider,
    tokens_input,
    tokens_output,
    cost_usd,
    latency_ms,
    status,
    error_message,
    metadata,
    created_by,
    created_at
   FROM public.ai_generation_logs;
CREATE VIEW public.study_material_stats AS  SELECT sm.id AS study_material_id_int,
    sm.slug,
    sm.title,
    count(DISTINCT c.id) AS chapter_count,
    count(DISTINCT sv.id) AS video_count,
    count(DISTINCT sp.id) AS pdf_count,
    count(DISTINCT tt.id) AS topic_test_count,
    count(DISTINCT
        CASE
            WHEN (t.subject_id = sm.id) THEN t.id
            ELSE NULL::integer
        END) AS direct_test_count
   FROM (((((public.study_materials sm
     LEFT JOIN public.subject_chapters c ON (((c.study_material_id = sm.id) AND (c.is_active = true))))
     LEFT JOIN public.subject_videos sv ON (((sv.study_material_id = sm.id) AND (sv.is_active = true))))
     LEFT JOIN public.subject_pdfs sp ON (((sp.study_material_id = sm.id) AND (sp.is_active = true))))
     LEFT JOIN public.topic_tests tt ON (((tt.study_material_id = sm.id) AND (tt.is_active = true))))
     LEFT JOIN public.tests t ON ((t.is_active = true)))
  GROUP BY sm.id, sm.slug, sm.title;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.achievement_definitions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.activity_logs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.affiliates FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.app_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.assets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.attempt_answers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.attempt_events FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.attempt_section_scores FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.attempts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.backups FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.banners FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.blogs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.bookmarks FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ca_quizzes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.community_comments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.community_votes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.concepts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.content_moderation_queue FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.coupons FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.current_affairs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.daily_quiz_attempts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.daily_quiz_questions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.daily_quizzes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.discussion_votes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.discussions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.doubts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.enrollments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.exam_categories FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.exam_info FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.exam_seasons FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.exam_static_content FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.exam_updates FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.exam_yearly_data FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.exams FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.faqs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.group_messages FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.group_post_comments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.group_posts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.leaderboard_entries FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.leaderboard_snapshots FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.leaderboards FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.live_tests FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.login_attempts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.media FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.migration_progress FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.navigation_config FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.page_content FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.passages FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.platform_stats FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.practice_answers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.practice_daily_sets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.practice_sessions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.practice_streaks FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.pro_passes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.promotions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.pyp_attempts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.pyp_papers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.question_assets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.question_attempts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.question_patterns FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.question_search_index FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.question_tag_map FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.questions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.quick_access FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.quizzes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.referrals FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.results FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.revision_queue FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.roles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.stages FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.study_group_members FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.study_group_messages FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.study_groups FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.study_materials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.study_streaks FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subject_chapters FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subject_pdfs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subject_subtopics FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subject_topics FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subject_units FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subject_videos FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subjects FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subscription_features FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subscription_plans FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.tag_configs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.test_attempts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.test_categories FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.test_sections FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.test_series FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.test_templates FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.testimonials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.tests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.topic_analytics FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.topic_resources FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.topic_tests FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ui_tag_configs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.user_achievements FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.user_recommendations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.user_topic_stats FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.wrong_questions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_attempts_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.attempts FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_bookmarks_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.bookmarks FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_chapters_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.subject_chapters FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_daily_quizzes_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.daily_quizzes FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_doubts_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.doubts FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_enforce_question_option_identity BEFORE INSERT OR UPDATE OF option_ids, correct_option_ids, options ON public.questions FOR EACH ROW EXECUTE FUNCTION public.enforce_question_option_identity();
CREATE TRIGGER trg_exams_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.exams FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_leaderboard_entries_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.leaderboard_entries FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_notifications_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_questions_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.questions FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_results_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.results FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_revision_queue_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.revision_queue FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_stages_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.stages FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_study_streaks_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.study_streaks FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_subjects_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.subjects FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_subscriptions_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_subtopics_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.subject_subtopics FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_sync_community_votes AFTER INSERT OR DELETE ON public.community_votes FOR EACH ROW EXECUTE FUNCTION public.sync_community_votes_to_group_post_likes();
CREATE TRIGGER trg_tag_configs_sync_contract BEFORE INSERT OR UPDATE ON public.tag_configs FOR EACH ROW EXECUTE FUNCTION public.sync_tag_configs_contract();
CREATE TRIGGER trg_test_series_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.test_series FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_tests_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.tests FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_topics_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.subject_topics FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_users_full_name_sync BEFORE INSERT OR UPDATE OF name, full_name ON public.users FOR EACH ROW EXECUTE FUNCTION public.sync_users_full_name();
CREATE TRIGGER trg_users_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.users FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trg_wrong_questions_public_id_uuid_immutable BEFORE UPDATE OF public_id_uuid ON public.wrong_questions FOR EACH ROW EXECUTE FUNCTION public.prevent_public_id_uuid_mutation();
CREATE TRIGGER trigger_cleanup_deleted_exam AFTER DELETE ON public.exams FOR EACH ROW EXECUTE FUNCTION public.cleanup_deleted_exam_from_users();
CREATE TRIGGER trigger_cleanup_deleted_series AFTER DELETE ON public.test_series FOR EACH ROW EXECUTE FUNCTION public.cleanup_deleted_series_from_users();
CREATE TRIGGER trigger_document_chunks_tsv BEFORE INSERT OR UPDATE ON public.document_chunks FOR EACH ROW EXECUTE FUNCTION public.document_chunks_tsv_trigger();
CREATE TRIGGER trigger_update_app_settings_updated_at BEFORE UPDATE ON public.app_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_attempt_answers_updated_at BEFORE UPDATE ON public.attempt_answers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_content_moderation_queue_updated_at BEFORE UPDATE ON public.content_moderation_queue FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_coupons_updated_at BEFORE UPDATE ON public.coupons FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_discussion_replies_updated_at BEFORE UPDATE ON public.discussion_replies FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_discussions_updated_at BEFORE UPDATE ON public.discussions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_embeddings_updated_at BEFORE UPDATE ON public.embeddings FOR EACH ROW EXECUTE FUNCTION public.update_embeddings_updated_at();
CREATE TRIGGER trigger_update_promotions_updated_at BEFORE UPDATE ON public.promotions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_referrals_updated_at BEFORE UPDATE ON public.referrals FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_study_group_members_updated_at BEFORE UPDATE ON public.study_group_members FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_study_group_messages_updated_at BEFORE UPDATE ON public.study_group_messages FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_study_groups_updated_at BEFORE UPDATE ON public.study_groups FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_subscriptions_updated_at BEFORE UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_update_transactions_updated_at BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trigger_user_array_referential_integrity BEFORE INSERT OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.check_user_array_referential_integrity();
CREATE TRIGGER trigger_users_pii_enc BEFORE INSERT OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.sync_users_pii_enc();
CREATE TRIGGER update_app_settings_updated_at BEFORE UPDATE ON public.app_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_chapters_updated_at BEFORE UPDATE ON public.subject_chapters FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_coupons_updated_at BEFORE UPDATE ON public.coupons FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_enrollments_updated_at BEFORE UPDATE ON public.enrollments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_exam_categories_updated_at BEFORE UPDATE ON public.exam_categories FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_exams_updated_at BEFORE UPDATE ON public.exams FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_media_updated_at BEFORE UPDATE ON public.media FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_notifications_updated_at BEFORE UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_questions_updated_at BEFORE UPDATE ON public.questions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_study_materials_updated_at BEFORE UPDATE ON public.study_materials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_subject_pdfs_updated_at BEFORE UPDATE ON public.subject_pdfs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_subject_videos_updated_at BEFORE UPDATE ON public.subject_videos FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_subjects_updated_at BEFORE UPDATE ON public.subjects FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_subscription_plans_updated_at BEFORE UPDATE ON public.subscription_plans FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_tag_configs_updated_at BEFORE UPDATE ON public.tag_configs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_test_categories_updated_at BEFORE UPDATE ON public.test_categories FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_test_series_updated_at BEFORE UPDATE ON public.test_series FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_tests_updated_at BEFORE UPDATE ON public.tests FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_topic_tests_updated_at BEFORE UPDATE ON public.topic_tests FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_topics_updated_at BEFORE UPDATE ON public.subject_topics FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
ALTER TABLE public.achievement_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_generation_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempt_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempt_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempt_passage_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempt_question_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempt_section_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY; ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ca_quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ca_quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coming_soon_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concepts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_moderation_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.csrf_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.current_affairs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dead_letter_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discussion_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discussion_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discussions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doubt_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doubts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.embeddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_cutoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_info ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_static_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_yearly_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fundamental_drill_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fundamental_skill_drills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_post_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_vault_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboard_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboard_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_mistake_vault ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_recommendation_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_study_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_topic_mastery ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.migration_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.navigation_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.official_question_occurrence_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.official_question_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.page_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.passage_blanks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.passage_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY; ALTER TABLE public.payments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_ai_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_approach_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_daily_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_streaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pro_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prompt_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pyp_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pyp_papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_approaches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_explanations_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_learning_telemetry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_patterns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_search_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_tag_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quick_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revision_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schema_migrations_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.section_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.series_stage_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stage_config_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stage_syllabi ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_group_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_streaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_pdfs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_subtopics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tag_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_category_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_id_remap_backup ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_state_machine ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.testimonials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.topic_analytics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.topic_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.topic_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY; ALTER TABLE public.transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.two_factor_secrets ENABLE ROW LEVEL SECURITY; ALTER TABLE public.two_factor_secrets FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ui_tag_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_fundamental_mastery ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_history_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_node_skill ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_topic_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY; ALTER TABLE public.users FORCE ROW LEVEL SECURITY;
ALTER TABLE public.video_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wrong_questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY achievement_definitions_admin ON public.achievement_definitions AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY achievements_admin_write ON public.achievements AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY achievements_public_read ON public.achievements AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY activity_logs_admin ON public.activity_logs AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY affiliates_admin ON public.affiliates AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY affiliates_self ON public.affiliates AS PERMISSIVE FOR SELECT TO PUBLIC USING (((public.current_user_id_setting() = user_id) OR (public.current_is_admin() = true)));
CREATE POLICY ai_conversations_user_policy ON public.ai_conversations AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY ai_generation_logs_admin ON public.ai_generation_logs AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY ai_messages_user_policy ON public.ai_messages AS PERMISSIVE FOR ALL TO PUBLIC USING (((EXISTS ( SELECT 1
   FROM public.ai_conversations c
  WHERE ((c.id = ai_messages.conversation_id) AND (((c.user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = c.user_id))))) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((EXISTS ( SELECT 1
   FROM public.ai_conversations c
  WHERE ((c.id = ai_messages.conversation_id) AND (((c.user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = c.user_id))))) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY anon_select_achievement_definitions ON public.achievement_definitions AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_app_settings ON public.app_settings AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_banners ON public.banners AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_concepts ON public.concepts AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_exam_static_content ON public.exam_static_content AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_faqs ON public.faqs AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_page_content ON public.page_content AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_platform_stats ON public.platform_stats AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_promotions ON public.promotions AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_pyp_papers ON public.pyp_papers AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_subscription_features ON public.subscription_features AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_subscription_plans ON public.subscription_plans AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_tag_configs ON public.tag_configs AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_testimonials ON public.testimonials AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY anon_select_ui_tag_configs ON public.ui_tag_configs AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY app_settings_admin ON public.app_settings AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY approach_vote_owner ON public.practice_approach_votes AS PERMISSIVE FOR ALL TO trstprep_app USING ((((user_id)::text = current_setting('app.current_user_id'::text, true)) OR (current_setting('app.is_admin'::text, true) = 'true'::text))) WITH CHECK ((((user_id)::text = current_setting('app.current_user_id'::text, true)) OR (current_setting('app.is_admin'::text, true) = 'true'::text)));
CREATE POLICY assets_admin ON public.assets AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY attempt_answers_admin ON public.attempt_answers AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY attempt_answers_insert_own ON public.attempt_answers AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((attempt_id IN ( SELECT attempts.id
   FROM public.attempts
  WHERE (attempts.user_id = ( SELECT public.current_user_id() AS current_user_id)))));
CREATE POLICY attempt_answers_select_own ON public.attempt_answers AS PERMISSIVE FOR SELECT TO authenticated USING ((attempt_id IN ( SELECT attempts.id
   FROM public.attempts
  WHERE (attempts.user_id = ( SELECT public.current_user_id() AS current_user_id)))));
CREATE POLICY attempt_answers_update_own ON public.attempt_answers AS PERMISSIVE FOR UPDATE TO authenticated USING ((attempt_id IN ( SELECT attempts.id
   FROM public.attempts
  WHERE (attempts.user_id = ( SELECT public.current_user_id() AS current_user_id)))));
CREATE POLICY attempt_events_admin ON public.attempt_events AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY attempt_events_insert_own ON public.attempt_events AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((attempt_id IN ( SELECT attempts.id
   FROM public.attempts
  WHERE (attempts.user_id = ( SELECT public.current_user_id() AS current_user_id)))));
CREATE POLICY attempt_events_select_own ON public.attempt_events AS PERMISSIVE FOR SELECT TO authenticated USING ((attempt_id IN ( SELECT attempts.id
   FROM public.attempts
  WHERE (attempts.user_id = ( SELECT public.current_user_id() AS current_user_id)))));
CREATE POLICY attempt_question_snapshots_admin ON public.attempt_question_snapshots AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY attempt_section_scores_admin ON public.attempt_section_scores AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY attempt_snapshots_api_insert_own ON public.attempt_question_snapshots AS PERMISSIVE FOR INSERT TO trstprep_app WITH CHECK ((EXISTS ( SELECT 1
   FROM public.attempts a
  WHERE ((a.id = attempt_question_snapshots.attempt_id) AND (a.user_id = ( SELECT public.current_user_id_setting() AS current_user_id_setting))))));
CREATE POLICY attempt_snapshots_api_select_own ON public.attempt_question_snapshots AS PERMISSIVE FOR SELECT TO trstprep_app USING ((EXISTS ( SELECT 1
   FROM public.attempts a
  WHERE ((a.id = attempt_question_snapshots.attempt_id) AND (a.user_id = ( SELECT public.current_user_id_setting() AS current_user_id_setting))))));
CREATE POLICY attempts_insert_own ON public.attempts AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY attempts_select_own ON public.attempts AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY attempts_self_guc ON public.attempts AS PERMISSIVE FOR ALL TO PUBLIC USING (((public.current_user_id_setting() = user_id) OR public.is_service_role() OR (public.current_is_admin() = true))) WITH CHECK (((public.current_user_id_setting() = user_id) OR public.is_service_role() OR (public.current_is_admin() = true)));
CREATE POLICY attempts_update_own ON public.attempts AS PERMISSIVE FOR UPDATE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY audit_logs_admin_read ON public.audit_logs AS PERMISSIVE FOR SELECT TO PUBLIC USING ((public.is_service_role() OR (public.current_is_admin() = true)));
CREATE POLICY audit_logs_user_policy ON public.audit_logs AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY auth_select_assets ON public.assets AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_coupons ON public.coupons AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_daily_quiz_questions ON public.daily_quiz_questions AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_daily_quizzes ON public.daily_quizzes AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_doubts ON public.doubts AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_leaderboard_entries ON public.leaderboard_entries AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_media ON public.media AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_question_patterns ON public.question_patterns AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_questions ON public.questions AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_quizzes ON public.quizzes AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_subject_parts ON public.subject_units AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_subject_pdfs ON public.subject_pdfs AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_subject_videos ON public.subject_videos AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_test_questions ON public.test_questions AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY auth_select_topic_tests ON public.topic_tests AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY backups_admin ON public.backups AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY banners_admin ON public.banners AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY bookmarks_delete_own ON public.bookmarks AS PERMISSIVE FOR DELETE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY bookmarks_insert_own ON public.bookmarks AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY bookmarks_select_own ON public.bookmarks AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY bookmarks_self_guc ON public.bookmarks AS PERMISSIVE FOR ALL TO PUBLIC USING (((public.current_user_id_setting() = user_id) OR public.is_service_role() OR (public.current_is_admin() = true))) WITH CHECK (((public.current_user_id_setting() = user_id) OR public.is_service_role() OR (public.current_is_admin() = true)));
CREATE POLICY bookmarks_update_own ON public.bookmarks AS PERMISSIVE FOR UPDATE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY catalog_quiz_attempt_owner_or_admin ON public.catalog_quiz_attempts AS PERMISSIVE FOR ALL TO trstprep_app USING ((((user_id)::text = current_setting('app.current_user_id'::text, true)) OR (current_setting('app.is_admin'::text, true) = 'true'::text))) WITH CHECK ((((user_id)::text = current_setting('app.current_user_id'::text, true)) OR (current_setting('app.is_admin'::text, true) = 'true'::text)));
CREATE POLICY certificates_user_policy ON public.certificates AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY chapters_admin ON public.subject_chapters AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY chapters_public_read ON public.subject_chapters AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY community_comments_public_read ON public.community_comments AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY community_votes_public_read ON public.community_votes AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY coupons_admin ON public.coupons AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY csrf_tokens_admin ON public.csrf_tokens AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY csrf_tokens_api_delete_expired ON public.csrf_tokens AS PERMISSIVE FOR DELETE TO trstprep_app USING ((expires_at < now()));
CREATE POLICY csrf_tokens_api_read_expired ON public.csrf_tokens AS PERMISSIVE FOR SELECT TO trstprep_app USING ((expires_at < now()));
CREATE POLICY csrf_tokens_api_session_key ON public.csrf_tokens AS PERMISSIVE FOR ALL TO trstprep_app USING (((auth_token_hash)::text = NULLIF(current_setting('app.csrf_token_hash'::text, true), ''::text))) WITH CHECK (((auth_token_hash)::text = NULLIF(current_setting('app.csrf_token_hash'::text, true), ''::text)));
CREATE POLICY csrf_tokens_delete_own ON public.csrf_tokens AS PERMISSIVE FOR DELETE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY csrf_tokens_insert_own ON public.csrf_tokens AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY csrf_tokens_select_own ON public.csrf_tokens AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY current_affairs_admin ON public.current_affairs AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY current_affairs_public_read ON public.current_affairs AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY daily_quiz_attempts_admin ON public.daily_quiz_attempts AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY daily_quiz_attempts_insert_own ON public.daily_quiz_attempts AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY daily_quiz_attempts_select_own ON public.daily_quiz_attempts AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY daily_quiz_questions_admin ON public.daily_quiz_questions AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY daily_quizzes_admin ON public.daily_quizzes AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY dead_letter_jobs_service_role_policy ON public.dead_letter_jobs AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY discussion_replies_author_write ON public.discussion_replies AS PERMISSIVE FOR ALL TO PUBLIC USING ((((author_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = author_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((author_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = author_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY discussion_replies_public_read ON public.discussion_replies AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY discussion_votes_delete_own ON public.discussion_votes AS PERMISSIVE FOR DELETE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY discussion_votes_insert_own ON public.discussion_votes AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY discussion_votes_public_read ON public.discussion_votes AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY discussion_votes_update_own ON public.discussion_votes AS PERMISSIVE FOR UPDATE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY discussions_delete_own ON public.discussions AS PERMISSIVE FOR DELETE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY discussions_insert_own ON public.discussions AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY discussions_public_read ON public.discussions AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY discussions_update_own ON public.discussions AS PERMISSIVE FOR UPDATE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY document_chunks_service_role_policy ON public.document_chunks AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY email_templates_service_role_policy ON public.email_templates AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY embeddings_service_role_policy ON public.embeddings AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY enrollments_insert_own ON public.enrollments AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY enrollments_select_own ON public.enrollments AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY exam_categories_admin ON public.exam_categories AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY exam_categories_public_read ON public.exam_categories AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY exam_cutoffs_admin_write ON public.exam_cutoffs AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY exam_cutoffs_public_read ON public.exam_cutoffs AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY exam_info_admin ON public.exam_info AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY exam_info_public_read ON public.exam_info AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY exam_updates_admin ON public.exam_updates AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY exam_updates_public_read ON public.exam_updates AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY exam_yearly_data_admin ON public.exam_yearly_data AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY exam_yearly_data_public_read ON public.exam_yearly_data AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY exams_admin ON public.exams AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY exams_public_read ON public.exams AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY faqs_admin ON public.faqs AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY fundamental_drill_sessions_user_policy ON public.fundamental_drill_sessions AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY fundamental_skill_drills_admin_write ON public.fundamental_skill_drills AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY fundamental_skill_drills_public_read ON public.fundamental_skill_drills AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY group_messages_public_read ON public.group_messages AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY group_post_comments_public_read ON public.group_post_comments AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY group_post_likes_public_read ON public.group_post_likes AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY group_posts_public_read ON public.group_posts AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY import_logs_admin ON public.import_logs AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY knowledge_vault_items_user_policy ON public.knowledge_vault_items AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY leaderboard_entries_admin ON public.leaderboard_entries AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY leaderboard_snapshots_admin ON public.leaderboard_snapshots AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY leaderboards_admin ON public.leaderboards AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY leaderboards_public_read ON public.leaderboards AS PERMISSIVE FOR SELECT TO PUBLIC USING (((is_active = true) OR (public.current_is_admin() = true)));
CREATE POLICY learner_mistake_vault_user_policy ON public.learner_mistake_vault AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY learner_recommendation_feedback_user_policy ON public.learner_recommendation_feedback AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY learner_recommendations_user_policy ON public.learner_recommendations AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY learner_study_health_user_policy ON public.learner_study_health AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY learner_topic_mastery_user_policy ON public.learner_topic_mastery AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY live_tests_admin ON public.live_tests AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY login_attempts_admin ON public.login_attempts AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY login_attempts_api_clear_failures ON public.login_attempts AS PERMISSIVE FOR DELETE TO trstprep_app USING ((successful IS FALSE));
CREATE POLICY login_attempts_api_read_failures ON public.login_attempts AS PERMISSIVE FOR SELECT TO trstprep_app USING ((successful IS FALSE));
CREATE POLICY login_attempts_api_record ON public.login_attempts AS PERMISSIVE FOR INSERT TO trstprep_app WITH CHECK ((successful IS NOT NULL));
CREATE POLICY media_admin ON public.media AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY migration_progress_no_client_access ON public.migration_progress AS PERMISSIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY navigation_config_admin ON public.navigation_config AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY nodes_admin_write ON public.nodes AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY nodes_public_read ON public.nodes AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY notifications_select_own ON public.notifications AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY notifications_update_own ON public.notifications AS PERMISSIVE FOR UPDATE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY outbox_events_service_role_policy ON public.outbox_events AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.is_service_role() OR (public.current_is_admin() = true))) WITH CHECK ((public.is_service_role() OR (public.current_is_admin() = true)));
CREATE POLICY page_content_admin ON public.page_content AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY payments_user_policy ON public.payments AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY permissions_service_role_policy ON public.permissions AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY platform_stats_admin ON public.platform_stats AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY practice_ai_cache_service_role_policy ON public.practice_ai_cache AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.is_service_role() OR (public.current_is_admin() = true))) WITH CHECK ((public.is_service_role() OR (public.current_is_admin() = true)));
CREATE POLICY practice_answers_user_policy ON public.practice_answers AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY practice_daily_sets_user_policy ON public.practice_daily_sets AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY practice_sessions_user_policy ON public.practice_sessions AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY practice_streaks_user_policy ON public.practice_streaks AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY pro_passes_admin ON public.pro_passes AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY pro_passes_self ON public.pro_passes AS PERMISSIVE FOR SELECT TO PUBLIC USING (((public.current_user_id_setting() = user_id) OR (public.current_is_admin() = true)));
CREATE POLICY promotions_admin ON public.promotions AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY prompt_templates_service_role_policy ON public.prompt_templates AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY pyp_attempts_admin ON public.pyp_attempts AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY pyp_papers_admin ON public.pyp_papers AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY question_approaches_user_policy ON public.question_approaches AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY question_attempts_insert_own ON public.question_attempts AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((attempt_id IN ( SELECT attempts.id
   FROM public.attempts
  WHERE (attempts.user_id = ( SELECT public.current_user_id() AS current_user_id)))));
CREATE POLICY question_attempts_select_own ON public.question_attempts AS PERMISSIVE FOR SELECT TO authenticated USING ((attempt_id IN ( SELECT attempts.id
   FROM public.attempts
  WHERE (attempts.user_id = ( SELECT public.current_user_id() AS current_user_id)))));
CREATE POLICY question_attempts_update_own ON public.question_attempts AS PERMISSIVE FOR UPDATE TO authenticated USING ((attempt_id IN ( SELECT attempts.id
   FROM public.attempts
  WHERE (attempts.user_id = ( SELECT public.current_user_id() AS current_user_id)))));
CREATE POLICY question_bookmarks_user_policy ON public.question_bookmarks AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY question_explanations_v2_admin_write ON public.question_explanations_v2 AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY question_explanations_v2_public_read ON public.question_explanations_v2 AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY question_identity_admin ON public.official_question_occurrence_revisions AS PERMISSIVE FOR ALL TO trstprep_app USING ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text)) WITH CHECK ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text));
CREATE POLICY question_identity_admin ON public.official_question_occurrences AS PERMISSIVE FOR ALL TO trstprep_app USING ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text)) WITH CHECK ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text));
CREATE POLICY question_identity_admin ON public.question_families AS PERMISSIVE FOR ALL TO trstprep_app USING ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text)) WITH CHECK ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text));
CREATE POLICY question_identity_admin ON public.question_variants AS PERMISSIVE FOR ALL TO trstprep_app USING ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text)) WITH CHECK ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text));
CREATE POLICY question_learning_telemetry_user_policy ON public.question_learning_telemetry AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY question_notes_user_policy ON public.question_notes AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY question_reports_user_policy ON public.question_reports AS PERMISSIVE FOR ALL TO PUBLIC USING ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK ((((user_id)::text = (auth.uid())::text) OR (public.current_user_id_setting() = user_id) OR (current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY question_versions_admin ON public.question_versions AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY quick_access_admin ON public.quick_access AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY quick_access_select_all ON public.quick_access AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY quiz_questions_admin_write ON public.quiz_questions AS PERMISSIVE FOR ALL TO trstprep_app USING ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text)) WITH CHECK ((( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text));
CREATE POLICY quiz_questions_public_read ON public.quiz_questions AS PERMISSIVE FOR SELECT TO trstprep_app USING (((EXISTS ( SELECT 1
   FROM public.quizzes qz
  WHERE ((qz.id = quiz_questions.quiz_id) AND (qz.is_public = true) AND (qz.is_active = true) AND (COALESCE(qz.is_deleted, false) = false)))) OR (( SELECT current_setting('app.is_admin'::text, true) AS current_setting) = 'true'::text)));
CREATE POLICY referrals_admin ON public.referrals AS PERMISSIVE FOR ALL TO PUBLIC USING ((public.current_is_admin() = true)) WITH CHECK ((public.current_is_admin() = true));
CREATE POLICY results_insert_own ON public.results AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY results_select_own ON public.results AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY revision_queue_delete_own ON public.revision_queue AS PERMISSIVE FOR DELETE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY revision_queue_insert_own ON public.revision_queue AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY revision_queue_select_own ON public.revision_queue AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY revision_queue_update_own ON public.revision_queue AS PERMISSIVE FOR UPDATE TO authenticated USING ((user_id = ( SELECT public.current_user_id() AS current_user_id)));
CREATE POLICY role_permissions_service_role_policy ON public.role_permissions AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY roles_service_role_policy ON public.roles AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY scoped_category_admin ON public.series_stage_categories AS PERMISSIVE FOR ALL TO trstprep_app USING ((current_setting('app.is_admin'::text, true) = 'true'::text)) WITH CHECK ((current_setting('app.is_admin'::text, true) = 'true'::text));
CREATE POLICY scoped_category_read ON public.series_stage_categories AS PERMISSIVE FOR SELECT TO trstprep_app USING ((is_visible OR (current_setting('app.is_admin'::text, true) = 'true'::text)));
CREATE POLICY section_aliases_admin_write ON public.section_aliases AS PERMISSIVE FOR ALL TO PUBLIC USING (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true))) WITH CHECK (((current_setting('role'::text, true) = 'service_role'::text) OR (current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text) OR (public.current_is_admin() = true)));
CREATE POLICY section_aliases_public_read ON public.section_aliases AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
CREATE POLICY service_role_all_access ON public.blogs AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.ca_quiz_attempts AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.ca_quizzes AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.coming_soon_features AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.content_moderation_queue AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.doubt_replies AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.exam_rooms AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.exam_seasons AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.messages AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.notification_preferences AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.passages AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.question_assets AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.question_search_index AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.question_tag_map AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.schema_migrations AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.schema_migrations_metadata AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.study_progress AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.tags AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.test_category_series AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.test_id_remap_backup AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.test_state_machine AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_access ON public.topic_resources AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
