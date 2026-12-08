ALTER TABLE public.wrong_questions ADD CONSTRAINT wrong_questions_test_id_fkey FOREIGN KEY (test_id) REFERENCES public.tests(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE public.wrong_questions ADD CONSTRAINT wrong_questions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
