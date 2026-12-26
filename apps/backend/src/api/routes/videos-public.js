import express from "express";
import rateLimit from "express-rate-limit";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { readQuery } from "../../../config/database-replicas.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { optionalAuth } from "../../middleware/auth.middleware.js";
import { validateCsrfToken } from "../../middleware/csrf.middleware.js";
import { requireFeatureAvailable } from "../../middleware/featureAvailability.middleware.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import { getClientIp } from "../../shared/utils/clientIp.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// Admin-configured availability gate (SettingsService coming-soon config).
router.use(requireFeatureAvailable("videos"));

// @route   GET /api/videos
router.get("/", optionalAuth, async (req, res) => {
  try {
    const canAccessPro = req.user ? EntitlementService.isPro(req.user) : false;
    // Prefer real subject_videos before legacy videos / study_materials stubs
    let subjectVideoRows = [];
    try {
      const subjectVideoRes = await readQuery(
        `SELECT
           sv.id, sv.study_material_id, sv.chapter_id, sv.topic_id, sv.title, sv.slug, sv.description,
           sv.video_url, sv.thumbnail, sv.duration, sv.order_index, sv.is_pro, sv.is_active,
           sv.created_at, sv.updated_at, sv.display_order, sv.public_id, sv.fortspy_id,
           sv.is_encrypted, sv.encryption_type, sv.views,
           sc.title AS chapter_title,
           sc.slug AS chapter_slug,
           COALESCE(s.name, sm.title) AS subject_name,
           COALESCE(s.slug, sm.slug) AS subject_slug,
           COALESCE(sv.subject_id, s.id, sc.subject_id) AS subject_id
         FROM subject_videos sv
         LEFT JOIN subject_chapters sc ON sv.chapter_id = sc.id
         LEFT JOIN subjects s ON COALESCE(sv.subject_id, sc.subject_id) = s.id
         LEFT JOIN study_materials sm ON sv.study_material_id = sm.id
         WHERE sv.is_active = true AND COALESCE(sv.is_deleted, false) = false
         ORDER BY sv.order_index NULLS LAST, sv.id ASC`,
      );
      subjectVideoRows = subjectVideoRes?.rows || [];
    } catch {
      subjectVideoRows = [];
    }

    let videos = subjectVideoRows.map((row) => ({
      id: row.public_id || row.id,
      _id: row.public_id || row.id,
      publicId: row.public_id || null,
      title: row.title,
      slug: row.slug,
      description: row.description,
      thumbnail: row.thumbnail,
      duration: row.duration,
      videoUrl: row.video_url,
      video_url: row.video_url,
      url: row.video_url,
      isPro: Boolean(row.is_pro),
      isFree: !row.is_pro,
      isActive: Boolean(row.is_active),
      studyMaterialId: row.study_material_id ?? null,
      chapterId: row.chapter_id ?? null,
      topicId: row.topic_id ?? null,
      subjectId: row.subject_id ?? null,
      subjectName: row.subject_name || "",
      subjectSlug: row.subject_slug || "",
      chapterTitle: row.chapter_title || "",
      chapterSlug: row.chapter_slug || "",
      views: row.views ?? 0,
      fortspyId: row.fortspy_id ?? null,
      isEncrypted: Boolean(row.is_encrypted),
      encryptionType: row.encryption_type ?? "AES-256-CTR",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    if (videos.length === 0) {
      videos = await dbHelpers.find("videos", { isActive: true });
    }
    if (!videos || videos.length === 0) {
      videos = await dbHelpers.find("studyMaterials", {
        isActive: true,
        type: "video",
      });
    }
    const sanitized = (videos || []).map((v) => {
      const { fortspyKey: _fk, fortspy_key: _fks, ...safe } = v;
      const isPro = Boolean(safe.isPro ?? safe.is_pro);
      if (isPro && !canAccessPro) {
        return {
          ...safe,
          videoUrl: null,
          video_url: null,
          url: null,
          fortspyId: null,
          fortspy_id: null,
          isLocked: true,
          requiresPro: true,
        };
      }
      return safe;
    });
    res.json({ success: true, data: sanitized, count: sanitized.length });
  } catch (error) {
    logger.error("Get videos error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/videos/:id   (id may be the integer PK or the vid_ UUID public_id)
router.get("/:id", optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;

    // Prefer resolving directly against subject_videos (by slug, integer id, or public_id)
    let video = null;
    const subjectVideoRows = await readQuery(
      `SELECT 
         sv.id, sv.study_material_id, sv.chapter_id, sv.topic_id, sv.title, sv.slug, sv.description, 
         sv.video_url, sv.thumbnail, sv.duration, sv.order_index, sv.is_pro, sv.is_active, 
         sv.created_at, sv.updated_at, sv.display_order, sv.is_deleted, 
         sv.deleted_at, sv.deleted_by, sv.public_id_uuid, sv.public_id, sv.fortspy_id, 
         sv.is_encrypted, sv.encryption_type,
         sc.title AS chapter_title,
         sc.slug AS chapter_slug,
         COALESCE(s.name, sm.title) AS subject_name,
         COALESCE(s.slug, sm.slug) AS subject_slug,
         COALESCE(s.id, sc.subject_id, sv.study_material_id) AS subject_id
       FROM subject_videos sv
       LEFT JOIN subject_chapters sc ON sv.chapter_id = sc.id
       LEFT JOIN subjects s ON sc.subject_id = s.id
       LEFT JOIN study_materials sm ON sv.study_material_id = sm.id
       WHERE (sv.slug = $1 OR sv.id::text = $1 OR sv.public_id = $1) AND (sv.is_deleted IS NOT TRUE)
       LIMIT 1`,
      [String(id)],
    );
    if (subjectVideoRows.rows.length > 0) {
      video = subjectVideoRows.rows[0];
    }
    if (!video) {
      video = await dbHelpers.findById("videos", id);
    }
    if (!video && !String(id).includes("_")) {
      // Avoid treating a study-material UUID as a video
      video = await dbHelpers.findById("studyMaterials", id);
    }

    const videoUrl = video?.videoUrl || video?.video_url || video?.url;
    const isActive = video?.is_active ?? video?.isActive;
    const isVideoType = video?.type === "video" || !!videoUrl;
    if (!video || !isActive || !isVideoType) {
      return res
        .status(404)
        .json({ success: false, message: "Video not found" });
    }

    const isPro = Boolean(video.is_pro ?? video.isPro ?? false);
    const canAccessPro = req.user ? EntitlementService.isPro(req.user) : false;
    const isLocked = isPro && !canAccessPro;

    const normalized = {
      id: video.public_id || video.id,
      _id: video.public_id || video.id,
      publicId: video.public_id || null,
      title: video.title,
      slug: video.slug,
      description: video.description,
      thumbnail: video.thumbnail,
      duration: video.duration,
      isPro,
      isFree: !isPro,
      isLocked,
      requiresPro: isLocked,
      instructor: "Expert Faculty",
      views: video.views ?? 0,
      createdAt: video.created_at ?? video.createdAt,
      studyMaterialId: video.study_material_id ?? video.studyMaterialId,
      chapterId: video.chapter_id ?? video.chapterId,
      topicId: video.topic_id ?? video.topicId,
      subjectId:
        video.subject_id ?? video.study_material_id ?? video.studyMaterialId,
      subject: video.subject_name || video.subject || "",
      subjectName: video.subject_name || video.subject || "",
      subjectSlug: video.subject_slug || "",
      chapterTitle: video.chapter_title || "",
      chapterSlug: video.chapter_slug || "",
      videoUrl: isLocked ? null : videoUrl,
      url: isLocked ? null : videoUrl,
      // FortSpy encrypted playback (migration 141). NOTE: fortspy_key is
      // NEVER exposed — /api/fortspy/generate-stream-token resolves it
      // server-side from fortspy_id.
      fortspyId: isLocked
        ? null
        : (video.fortspy_id ?? video.fortspyId ?? null),
      isEncrypted: video.is_encrypted ?? video.isEncrypted ?? false,
      encryptionType:
        video.encryption_type ?? video.encryptionType ?? "AES-256-CTR",
    };
    res.json({ success: true, data: normalized });
  } catch (error) {
    logger.error("Get video error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

const noProgress = { lastTimestamp: 0, totalTimeSpent: 0 };

const progressProjection =
  "video_id, last_timestamp, total_time_spent, EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_at";

const toProgress = (row) =>
  row
    ? {
        videoId: row.video_id,
        lastTimestamp: Number(row.last_timestamp) || 0,
        totalTimeSpent: Number(row.total_time_spent) || 0,
        updatedAt: Number(row.updated_at),
      }
    : { ...noProgress };

const maxProgressValue = 99_999_999.99;

const progressNumber = (value) => {
  const number =
    typeof value === "number" || typeof value === "string"
      ? Number(value)
      : NaN;
  return Number.isFinite(number)
    ? Math.round(Math.min(maxProgressValue, Math.max(number, 0)) * 100) / 100
    : 0;
};

const viewerId = (req) => {
  const id = Number(req.user?.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const writeProgress = async (userId, id, timestamp, time, mode) => {
  // The mode is chosen by the route, not by a request field.
  const total =
    mode === "delta"
      ? "LEAST(99999999.99, COALESCE(video_progress.total_time_spent, 0) + EXCLUDED.total_time_spent)"
      : "GREATEST(COALESCE(video_progress.total_time_spent, 0), EXCLUDED.total_time_spent)";
  const { rows } = await pool.query(
    `INSERT INTO video_progress (user_id, video_id, last_timestamp, total_time_spent, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id, video_id) DO UPDATE SET
       last_timestamp = EXCLUDED.last_timestamp,
       total_time_spent = ${total},
       updated_at = NOW()
     RETURNING ${progressProjection}`,
    [userId, id, timestamp, time],
  );
  return toProgress(rows[0]);
};

const recordActivity = async (
  userId,
  id,
  sessionId,
  sequence,
  timestamp,
  time,
) => {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query(
      `INSERT INTO video_progress (user_id, video_id)
       VALUES ($1, $2) ON CONFLICT (user_id, video_id) DO NOTHING`,
      [userId, id],
    );
    // Lock the shared progress row before reading a session's high-water
    // mark. This serializes updates from multiple backend instances.
    const { rows: progress } = await db.query(
      `SELECT ${progressProjection} FROM video_progress
       WHERE user_id = $1 AND video_id = $2 FOR UPDATE`,
      [userId, id],
    );
    const { rows: previous } = await db.query(
      `SELECT total_time_spent, last_sequence FROM video_progress_session_totals
       WHERE user_id = $1 AND video_id = $2 AND session_id = $3`,
      [userId, id, sessionId],
    );
    const previousTime = Number(previous[0]?.total_time_spent) || 0;
    const previousSequence = Number(previous[0]?.last_sequence) || 0;
    const isLatest =
      sequence > 0
        ? sequence > previousSequence
        : previousSequence === 0 && time >= previousTime;
    const delta = Math.max(0, time - previousTime);
    let updated = progress[0];
    if (isLatest || delta > 0) {
      await db.query(
        `INSERT INTO video_progress_session_totals
           (user_id, video_id, session_id, total_time_spent, last_sequence)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, video_id, session_id) DO UPDATE SET
           total_time_spent = EXCLUDED.total_time_spent,
           last_sequence = EXCLUDED.last_sequence`,
        [
          userId,
          id,
          sessionId,
          Math.max(time, previousTime),
          Math.max(sequence, previousSequence),
        ],
      );
      const { rows } = await db.query(
        `UPDATE video_progress SET
           last_timestamp = CASE WHEN $3::boolean THEN $4 ELSE last_timestamp END,
           total_time_spent = LEAST(99999999.99, COALESCE(total_time_spent, 0) + $5),
           updated_at = NOW()
         WHERE user_id = $1 AND video_id = $2
         RETURNING ${progressProjection}`,
        [userId, id, isLatest, timestamp, delta],
      );
      updated = rows[0];
    }
    await db.query("COMMIT");
    return toProgress(updated);
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
};

const videoViewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: process.env.NODE_ENV === "development" ? 300 : 30,
  message: {
    success: false,
    message: "Too many requests, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `video-view-${req.user?.id || getClientIp(req)}`,
});

// @route   POST /api/videos/:id/view
router.post("/:id/view", videoViewLimiter, async (req, res) => {
  try {
    const { id } = req.params;
    await pool
      .query(
        `UPDATE subject_videos SET views = COALESCE(views, 0) + 1 WHERE id::text = $1 OR public_id = $1`,
        [String(id)],
      )
      .catch(() => {});

    res.json({ success: true, message: "View recorded" });
  } catch {
    res.json({ success: true, message: "View ignored" });
  }
});

// Guests keep progress in browser storage. No anonymous progress is
// retained or ever sent to a second guest by the server.
router.post("/:id/activity", optionalAuth, async (req, res) => {
  try {
    const userId = viewerId(req);
    if (!userId) return res.json({ success: true, data: noProgress });
    const { id } = req.params;
    const {
      sessionId,
      lastTimestamp,
      totalTimeSpent,
      batchSequence,
      expectedUserId,
    } = req.body ?? {};
    // An unload beacon from an old account can arrive after the browser's
    // cookie has switched accounts. The client ID only fences stale writes;
    // the authenticated request remains the authority for DB ownership.
    if (expectedUserId != null && String(expectedUserId) !== String(userId)) {
      return res
        .status(409)
        .json({ success: false, message: "Video session account changed" });
    }
    const timestamp = progressNumber(lastTimestamp);
    const total = progressNumber(totalTimeSpent);
    const sequence =
      Number.isSafeInteger(batchSequence) && batchSequence > 0
        ? batchSequence
        : 0;
    const validSession =
      typeof sessionId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(sessionId);
    const data = validSession
      ? await recordActivity(userId, id, sessionId, sequence, timestamp, total)
      : await writeProgress(userId, id, timestamp, total, "checkpoint");
    return res.json({ success: true, data });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/user/progress-map", optionalAuth, async (req, res) => {
  try {
    const userId = viewerId(req);
    if (!userId) return res.json({ success: true, data: {} });
    const { rows } = await pool.query(
      `SELECT ${progressProjection} FROM video_progress WHERE user_id = $1`,
      [userId],
    );
    return res.json({
      success: true,
      data: Object.fromEntries(
        rows.map((row) => [row.video_id, toProgress(row)]),
      ),
    });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post(
  "/:id/progress",
  optionalAuth,
  validateCsrfToken,
  async (req, res) => {
    try {
      const userId = viewerId(req);
      if (!userId) return res.json({ success: true, data: noProgress });
      const { id } = req.params;
      const { lastTimestamp, totalTimeSpent } = req.body ?? {};
      const data = await writeProgress(
        userId,
        id,
        progressNumber(lastTimestamp),
        progressNumber(totalTimeSpent),
        "delta",
      );
      return res.json({ success: true, data });
    } catch (error) {
      return res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.get("/:id/progress", optionalAuth, async (req, res) => {
  try {
    const userId = viewerId(req);
    if (!userId) return res.json({ success: true, data: noProgress });
    const { id } = req.params;
    const { rows } = await pool.query(
      `SELECT ${progressProjection} FROM video_progress
       WHERE user_id = $1 AND video_id = $2`,
      [userId, id],
    );
    return res.json({ success: true, data: toProgress(rows[0]) });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
