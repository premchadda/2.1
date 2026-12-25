-- Per-session high-water marks let retrying or out-of-order telemetry
-- contribute each watched second at most once across backend instances.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.video_progress_session_totals (
    user_id INTEGER NOT NULL,
    video_id VARCHAR(100) NOT NULL,
    session_id VARCHAR(128) NOT NULL,
    total_time_spent NUMERIC(10, 2) NOT NULL CHECK (total_time_spent >= 0),
    last_sequence BIGINT NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
    PRIMARY KEY (user_id, video_id, session_id),
    CONSTRAINT fk_video_progress_session_owner
        FOREIGN KEY (user_id, video_id)
        REFERENCES public.video_progress (user_id, video_id)
        ON DELETE CASCADE
);

ALTER TABLE public.video_progress_session_totals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.video_progress_session_totals FROM PUBLIC, anon, authenticated;
