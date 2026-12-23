/**
 * Study Materials Public API Routes
 *
 * ROUTING PATTERN: SLUG-FIRST WITH ID FALLBACK
 * =============================================
 * Public endpoints first try to find by 'slug' (SEO-friendly URLs),
 * then fall back to '_id' if slug is not found. This enables:
 * - SEO-friendly URLs like /study/reasoning, /study/quantitative-aptitude
 * - Backward compatibility when slug is missing (uses ID instead)
 *
 * Available Routes:
 * - GET /api/study                    → List all study materials (public)
 * - GET /api/study/:slugOrId          → Get single material by slug (preferred) or ID (fallback)
 * - GET /api/study/:slugOrId/chapters → Get chapters for a material by slug or ID
 *
 * Admin Routes (see admin.js):
 * - GET /api/admin/study-materials           → List all materials (admin)
 * - GET /api/admin/study-materials/:id       → Get by database ID (admin)
 * - POST /api/admin/study-materials          → Create new material
 * - PUT /api/admin/study-materials/:id       → Update by ID
 * - DELETE /api/admin/study-materials/:id    → Soft delete by ID
 * - PUT /api/admin/study-materials/:id/restore → Restore from trash
 *
 * COLLECTION: studyMaterials
 * Fields: _id, name, slug, description, icon, isPro, isActive, order
 *
 * Related Collections:
 * - chapters (linked via studyMaterialId)
 * - subjectVideos (linked via studyMaterialId)
 * - subjectPdfs (linked via studyMaterialId)
 * - topicTests (linked via studyMaterialId)
 */
import express from "express";
import { studyListingSources } from "../../shared/utils/curriculum-subjects.js";
import { findEntityByIdentifier } from "../../shared/utils/identifier-utils.js";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";
import { optionalAuth } from "../../middleware/auth.middleware.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import logger from "../../infrastructure/logger/logger.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import {
  registerStudyCacheReset,
  invalidateStudyCaches,
} from "../../utils/cache.js";

const router = express.Router();

// Memoized loader for the (rarely-changing) active study_materials table.
// Resolving media scope for every subject used to re-scan this whole table
// 2x per subject, which is the dominant cost behind the /api/study 504s.
let _studyMaterialsCache = null;
let _studyMaterialsCacheTime = 0;
const STUDY_MATERIALS_CACHE_TTL = 60 * 1000;
let _studyListCache = null;
let _studyListCacheExpires = 0;

registerStudyCacheReset(() => {
  _studyMaterialsCache = null;
  _studyMaterialsCacheTime = 0;
  _studyListCache = null;
  _studyListCacheExpires = 0;
});

export function redactStudyMaterialForUser(item, canAccessPro) {
  if (!item) return item;
  const isPro = Boolean(item.isPro ?? item.is_pro ?? false);
  const locked = isPro && !canAccessPro;
  if (!locked) {
    return {
      ...item,
      isPro,
      isLocked: false,
      requiresPro: isPro,
    };
  }
  const redactedMetadata =
    item.metadata &&
    typeof item.metadata === "object" &&
    !Array.isArray(item.metadata)
      ? {
          ...item.metadata,
          content: null,
          htmlContent: null,
          html_content: null,
          url: null,
          filePath: null,
          file_path: null,
        }
      : null;
  return {
    ...item,
    isPro: true,
    isLocked: true,
    requiresPro: true,
    content: null,
    htmlContent: null,
    html_content: null,
    url: null,
    filePath: null,
    file_path: null,
    metadata: redactedMetadata,
  };
}

function studyMaterialMatchesSubject(sm, subject, subjectId) {
  const smSubjectId = sm.subjectId ?? sm.subject_id;
  if (
    smSubjectId != null &&
    smSubjectId !== "" &&
    subjectId != null &&
    String(smSubjectId) === String(subjectId)
  ) {
    return true;
  }
  const subjectSlug = subject?.slug;
  const smSlug = sm.slug;
  if (subjectSlug && smSlug && subjectSlug === smSlug) return true;
  const subjectName = (subject?.name || subject?.title || "")
    .toLowerCase()
    .trim();
  const smName = (sm.name || sm.title || "").toLowerCase().trim();
  return Boolean(subjectName && smName && subjectName === smName);
}

function extractStudyMaterialNoteFields(sm) {
  const meta =
    sm?.metadata &&
    typeof sm.metadata === "object" &&
    !Array.isArray(sm.metadata)
      ? sm.metadata
      : {};
  const content = sm?.content ?? meta.content ?? null;
  const htmlContent =
    sm?.htmlContent ??
    sm?.html_content ??
    meta.htmlContent ??
    meta.html_content ??
    null;
  return {
    ...(content !== null && content !== undefined ? { content } : {}),
    ...(htmlContent !== null && htmlContent !== undefined
      ? { htmlContent }
      : {}),
  };
}

async function getActiveStudyMaterials(dbHelpers) {
  const now = Date.now();
  if (
    _studyMaterialsCache &&
    now - _studyMaterialsCacheTime < STUDY_MATERIALS_CACHE_TTL
  ) {
    return _studyMaterialsCache;
  }
  try {
    const all = await dbHelpers.find("studyMaterials", { isActive: true });
    _studyMaterialsCache = all;
    _studyMaterialsCacheTime = now;
    return all;
  } catch {
    return _studyMaterialsCache || [];
  }
}

// Build the set of IDs a subject's media may be linked through (subject_id,
// matching study_material_id, chapter_id, or topic_id), using bulk-loaded data.
// Keep subject IDs separate from study_material IDs so numeric IDs never collide
// (e.g., subjects.id=1 vs study_materials.id=1).
function buildStudyMediaScope(
  subject,
  subjectId,
  studyMaterials,
  subjectChapterIds,
  topicIdsByChapter,
) {
  const subjectIds = new Set();
  if (subjectId != null && subjectId !== "") {
    subjectIds.add(subjectId);
    subjectIds.add(String(subjectId));
    if (
      typeof subjectId === "number" ||
      (typeof subjectId === "string" && /^\d+$/.test(String(subjectId)))
    ) {
      subjectIds.add(parseInt(String(subjectId), 10));
    }
  }

  const idsToSearch = new Set();

  const topicIds = new Set();
  for (const cid of subjectChapterIds) {
    const t = topicIdsByChapter.get(cid);
    if (t) for (const id of t) topicIds.add(id);
  }

  for (const sm of studyMaterials) {
    if (studyMaterialMatchesSubject(sm, subject, subjectId)) {
      const matchId = sm.id ?? sm._id;
      if (matchId != null && matchId !== "") {
        idsToSearch.add(matchId);
        idsToSearch.add(String(matchId));
      }
    }
  }

  return {
    subjectIds,
    idsToSearch,
    chapterIds: subjectChapterIds,
    topicIds: [...topicIds],
  };
}

// @route   GET /api/study
// @desc    Get all study materials (subjects + standalone study_materials)
router.get(
  "/",
  optionalAuth,
  responseCache("study-materials", 300, { userScoped: true }),
  async (req, res) => {
    try {
      const canAccessPro = EntitlementService.isPro(req.user);

      if (_studyListCache && Date.now() < _studyListCacheExpires) {
        const gated = _studyListCache.map((item) =>
          redactStudyMaterialForUser(item, canAccessPro),
        );
        return res.json({
          success: true,
          count: gated.length,
          data: gated,
        });
      }

      const [subjects, studyMaterials, videosRes, pdfsRes, testsRes] =
        await Promise.all([
          dbHelpers.find("subjects", { isActive: true }),
          getActiveStudyMaterials(dbHelpers),
          dbHelpers.pool.query(
            `SELECT id, study_material_id, chapter_id, topic_id FROM subject_videos WHERE is_active = true AND (is_deleted = false OR is_deleted IS NULL)`,
          ),
          dbHelpers.pool.query(
            `SELECT id, study_material_id, chapter_id, topic_id FROM subject_pdfs WHERE is_active = true AND (is_deleted = false OR is_deleted IS NULL)`,
          ),
          dbHelpers.pool.query(
            `SELECT id, study_material_id, chapter_id, topic_id FROM topic_tests WHERE is_active = true AND (is_deleted = false OR is_deleted IS NULL)`,
          ),
        ]);

      const allVideos = videosRes.rows;
      const allPdfs = pdfsRes.rows;
      const allTests = testsRes.rows;

      const subjectIds = subjects
        .map((s) => s.id ?? s._id)
        .filter((id) => id != null);
      const studyMaterialIds = studyMaterials
        .map((sm) => sm.id ?? sm._id)
        .filter((id) => id != null);

      const allChapters =
        subjectIds.length || studyMaterialIds.length
          ? (
              await dbHelpers.pool.query(
                `SELECT id, subject_id, study_material_id
                 FROM subject_chapters
                 WHERE (
                   (cardinality($1::int[]) > 0 AND subject_id = ANY($1::int[]))
                   OR (cardinality($2::int[]) > 0 AND study_material_id = ANY($2::int[]))
                 )
                 AND is_active = true
                 AND (is_deleted = false OR is_deleted IS NULL)`,
                [subjectIds, studyMaterialIds],
              )
            ).rows
          : [];

      const chapterIds = allChapters
        .map((c) => c.id ?? c._id)
        .filter((id) => id != null);

      const allTopics = chapterIds.length
        ? (
            await dbHelpers.pool.query(
              `SELECT id, chapter_id FROM subject_topics WHERE chapter_id = ANY($1::int[]) AND is_active = true AND (is_deleted = false OR is_deleted IS NULL)`,
              [chapterIds],
            )
          ).rows
        : [];

      // Index chapters by subject_id and study_material_id for O(1) lookup.
      const chaptersBySubject = new Map();
      const chaptersByMaterial = new Map();
      for (const c of allChapters) {
        const sid = c.subjectId ?? c.subject_id;
        if (sid != null) {
          if (!chaptersBySubject.has(sid)) chaptersBySubject.set(sid, []);
          chaptersBySubject.get(sid).push(c);
        }
        const mid = c.studyMaterialId ?? c.study_material_id;
        if (mid != null) {
          if (!chaptersByMaterial.has(mid)) chaptersByMaterial.set(mid, []);
          chaptersByMaterial.get(mid).push(c);
        }
      }

      const topicIdsByChapter = new Map();
      for (const t of allTopics) {
        const cid = t.chapterId ?? t.chapter_id;
        if (cid == null) continue;
        if (!topicIdsByChapter.has(cid)) topicIdsByChapter.set(cid, []);
        topicIdsByChapter.get(cid).push(t.id ?? t._id);
      }

      const matchedStudyMaterialIds = new Set();

      const listing = studyListingSources(subjects, studyMaterials);
      const materialsWithCounts = listing.subjects.map((subject) => {
        const subjectId = subject.id ?? subject._id;
        const matchingSms = studyMaterials.filter((sm) =>
          studyMaterialMatchesSubject(sm, subject, subjectId),
        );
        const matchingSm = matchingSms[0] || null;
        for (const sm of matchingSms) {
          const mid = sm.id ?? sm._id;
          if (mid != null) matchedStudyMaterialIds.add(String(mid));
        }

        const mergedChapterMap = new Map();
        for (const c of chaptersBySubject.get(subjectId) || []) {
          mergedChapterMap.set(c.id ?? c._id, c);
        }
        for (const sm of matchingSms) {
          for (const c of chaptersByMaterial.get(sm.id ?? sm._id) || []) {
            mergedChapterMap.set(c.id ?? c._id, c);
          }
        }
        const subjectChapters = [...mergedChapterMap.values()];
        const subjectChapterIds = subjectChapters
          .map((c) => c.id ?? c._id)
          .filter((id) => id != null);

        let topicsCount = 0;
        for (const cid of subjectChapterIds) {
          topicsCount += (topicIdsByChapter.get(cid) || []).length;
        }

        const scope = buildStudyMediaScope(
          subject,
          subjectId,
          studyMaterials,
          subjectChapterIds,
          topicIdsByChapter,
        );

        const chapterIdSet = new Set(scope.chapterIds.map(String));
        scope.chapterIds.forEach((id) => chapterIdSet.add(Number(id)));
        const topicIdSet = new Set(scope.topicIds.map(String));
        scope.topicIds.forEach((id) => topicIdSet.add(Number(id)));

        const matchesScope = (item) => {
          const itemSubjectId = item.subject_id ?? item.subjectId;
          if (itemSubjectId != null && scope.subjectIds.has(itemSubjectId))
            return true;
          const smId = item.study_material_id ?? item.studyMaterialId;
          if (smId != null && scope.idsToSearch.has(smId)) return true;
          const cId = item.chapter_id ?? item.chapterId;
          if (
            cId != null &&
            (chapterIdSet.has(cId) || chapterIdSet.has(String(cId)))
          )
            return true;
          const tId = item.topic_id ?? item.topicId;
          if (
            tId != null &&
            (topicIdSet.has(tId) || topicIdSet.has(String(tId)))
          )
            return true;
          return false;
        };

        const videos = allVideos.filter(matchesScope).length;
        const pdfs = allPdfs.filter(matchesScope).length;
        const topicTests = allTests.filter(matchesScope).length;

        const finalTitle =
          subject.title ||
          subject.name ||
          matchingSm?.title ||
          matchingSm?.name ||
          "Study Material";
        const finalIcon = subject.icon || matchingSm?.icon || null;
        const finalChapters =
          subjectChapters.length > 0
            ? subjectChapters.length
            : matchingSm?.chapters != null
              ? Number(matchingSm.chapters)
              : Number(subject.chapters) || 0;
        const finalTopics =
          topicsCount > 0
            ? topicsCount
            : matchingSm?.topics != null
              ? Number(matchingSm.topics)
              : Number(subject.topics) || 0;
        const finalVideos =
          videos > 0
            ? videos
            : matchingSm?.videos != null
              ? Number(matchingSm.videos)
              : Number(subject.videos) || 0;
        const finalPdfs =
          pdfs > 0
            ? pdfs
            : matchingSm?.pdf != null
              ? Number(matchingSm.pdf)
              : matchingSm?.pdfs != null
                ? Number(matchingSm.pdfs)
                : Number(subject.pdf || subject.pdfs) || 0;
        const finalTests =
          topicTests > 0
            ? topicTests
            : matchingSm?.tests != null
              ? Number(matchingSm.tests)
              : Number(subject.tests) || 0;
        const finalColor = subject.color || matchingSm?.color || "#6366f1";
        const noteFields = extractStudyMaterialNoteFields(matchingSm);

        return {
          _id: subject._id || subject.id,
          id: subject.id || subject._id,
          studyMaterialId: matchingSm
            ? (matchingSm.id ?? matchingSm._id)
            : null,
          slug: subject.slug,
          title: finalTitle,
          icon: finalIcon,
          topics: finalTopics,
          chapters: finalChapters,
          videos: finalVideos,
          pdf: finalPdfs,
          tests: finalTests,
          color: finalColor,
          bg: finalColor + "20",
          description: subject.description || matchingSm?.description || "",
          isPro: Boolean(
            subject.isPro ??
            subject.is_pro ??
            matchingSm?.isPro ??
            matchingSm?.is_pro ??
            false,
          ),
          ...noteFields,
          subjectGroup:
            subject.subjectGroup ||
            subject.subject_group ||
            matchingSm?.subjectGroup ||
            null,
          order: subject.order ?? subject.sort_order ?? 0,
          isActive: subject.isActive ?? subject.is_active ?? true,
          createdAt: subject.createdAt || subject.created_at,
          updatedAt: subject.updatedAt || subject.updated_at,
        };
      });

      // Keep standalone materials, but not legacy aliases of curriculum groups.
      for (const sm of listing.materials) {
        if (sm.isDeleted || sm.is_deleted) continue;
        const smId = sm.id ?? sm._id;
        if (smId == null || matchedStudyMaterialIds.has(String(smId))) continue;
        const smChapters = chaptersByMaterial.get(smId) || [];
        const smChapterIds = smChapters
          .map((c) => c.id ?? c._id)
          .filter((id) => id != null);
        const smTopicIds = smChapterIds.flatMap(
          (cid) => topicIdsByChapter.get(cid) || [],
        );
        const cSet = new Set(smChapterIds.map(String));
        const tSet = new Set(smTopicIds.map(String));
        const matchesSm = (item) => {
          const itemSmId = item.study_material_id ?? item.studyMaterialId;
          if (itemSmId != null && String(itemSmId) === String(smId))
            return true;
          const cId = item.chapter_id ?? item.chapterId;
          if (cId != null && cSet.has(String(cId))) return true;
          const tId = item.topic_id ?? item.topicId;
          if (tId != null && tSet.has(String(tId))) return true;
          return false;
        };
        const smColor = sm.color || "#6366f1";
        const noteFields = extractStudyMaterialNoteFields(sm);
        materialsWithCounts.push({
          _id: smId,
          id: smId,
          studyMaterialId: smId,
          subjectId: sm.subjectId ?? sm.subject_id ?? null,
          isStandalone: true,
          slug: sm.slug,
          title: sm.title || sm.name || "Study Material",
          icon: sm.icon || null,
          topics: smTopicIds.length || Number(sm.topics) || 0,
          chapters: smChapters.length || Number(sm.chapters) || 0,
          videos: allVideos.filter(matchesSm).length || Number(sm.videos) || 0,
          pdf:
            allPdfs.filter(matchesSm).length || Number(sm.pdf || sm.pdfs) || 0,
          tests: allTests.filter(matchesSm).length || Number(sm.tests) || 0,
          color: smColor,
          bg: sm.bg || `${smColor}20`,
          description: sm.description || "",
          type: sm.type || null,
          url: sm.url || null,
          isPro: Boolean(sm.isPro ?? sm.is_pro ?? false),
          ...noteFields,
          subjectGroup: sm.subjectGroup || sm.subject_group || null,
          order: sm.order ?? sm.displayOrder ?? sm.display_order ?? 0,
          isActive: sm.isActive ?? sm.is_active ?? true,
          createdAt: sm.createdAt || sm.created_at,
          updatedAt: sm.updatedAt || sm.updated_at,
        });
      }

      // Sort by order: featured positive order first, then standalone, then grouped
      materialsWithCounts.sort((a, b) => {
        const orderA =
          a.order && a.order > 0 ? a.order : a.subjectGroup ? 100 : 50;
        const orderB =
          b.order && b.order > 0 ? b.order : b.subjectGroup ? 100 : 50;
        if (orderA !== orderB) return orderA - orderB;
        return (a.title || "").localeCompare(b.title || "");
      });

      _studyListCache = materialsWithCounts;
      _studyListCacheExpires = Date.now() + 5 * 60 * 1000;

      const gated = materialsWithCounts.map((item) =>
        redactStudyMaterialForUser(item, canAccessPro),
      );
      res.json({
        success: true,
        count: gated.length,
        data: gated,
      });
    } catch (error) {
      logger.error(
        { code: error?.code || "STUDY_LIST_FAILED" },
        "[study] list failed",
      );
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

const sortByOrderAndId = (left, right) => {
  const leftOrder = left?.orderIndex ?? left?.order ?? 0;
  const rightOrder = right?.orderIndex ?? right?.order ?? 0;
  if (leftOrder !== rightOrder) return leftOrder - rightOrder;
  return (left?.id ?? 0) - (right?.id ?? 0);
};

async function findSubjectBySlugOrId(dbHelpers, slugOrId) {
  // First try the legacy `subjects` table (slug or numeric ID)
  const found = await findEntityByIdentifier(dbHelpers, "subjects", slugOrId, {
    slugFields: ["slug"],
  });
  if (found) {
    if (
      found.isActive === false ||
      found.is_active === false ||
      found.isDeleted ||
      found.is_deleted
    )
      return null;
    const allStudyMaterials = await getActiveStudyMaterials(dbHelpers);
    const matchingSm = allStudyMaterials.find((sm) =>
      studyMaterialMatchesSubject(sm, found, found.id ?? found._id),
    );
    return {
      ...found,
      ...(matchingSm
        ? {
            studyMaterialId: matchingSm.id ?? matchingSm._id,
            studyMaterialNumericId: matchingSm._id ?? matchingSm.id,
            isPro: Boolean(
              found.isPro ??
              found.is_pro ??
              matchingSm.isPro ??
              matchingSm.is_pro ??
              false,
            ),
            ...extractStudyMaterialNoteFields(matchingSm),
          }
        : {}),
    };
  }

  // Fall back to the `study_materials` table (admin-created entries)
  const sm = await findEntityByIdentifier(
    dbHelpers,
    "studyMaterials",
    slugOrId,
    {
      slugFields: ["slug"],
    },
  );
  if (
    !sm ||
    sm.isActive === false ||
    sm.is_active === false ||
    sm.isDeleted ||
    sm.is_deleted
  )
    return null;
  const canonicalSubjectId = sm.subjectId ?? sm.subject_id;
  if (canonicalSubjectId != null) {
    const linkedSubject = await dbHelpers.findById(
      "subjects",
      canonicalSubjectId,
    );
    if (
      !linkedSubject ||
      linkedSubject.isActive === false ||
      linkedSubject.is_active === false ||
      linkedSubject.isDeleted ||
      linkedSubject.is_deleted
    )
      return null;
  }

  // Use the linked subject_id for content resolution when present;
  // standalone study_materials (subject_id IS NULL) resolve by studyMaterialId
  // so numeric IDs 1..4 never collide with unrelated subjects.
  const linkedSubjectId = sm.subjectId ?? sm.subject_id ?? null;
  const isStandaloneStudyMaterial = linkedSubjectId == null;
  const resolvedSubjectId = linkedSubjectId ?? sm._id ?? sm.id;

  return {
    ...sm,
    ...extractStudyMaterialNoteFields(sm),
    name: sm.name || sm.title,
    title: sm.title || sm.name,
    id: resolvedSubjectId,
    _id: resolvedSubjectId,
    isStandaloneStudyMaterial,
    studyMaterialId: sm.id ?? sm._id,
    studyMaterialNumericId: sm._id ?? sm.id,
  };
}

function looseIdEquals(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return String(a) === String(b);
}

/** All id shapes we compare against DB foreign keys (int / string drift). */
function collectKeySet(record) {
  const keys = new Set();
  if (!record || typeof record !== "object") return keys;
  for (const v of [record.id, record._id]) {
    if (v === undefined || v === null || v === "") continue;
    keys.add(v);
    keys.add(String(v));
    if (
      typeof v === "number" ||
      (typeof v === "string" && /^[0-9]+$/.test(String(v)))
    ) {
      keys.add(parseInt(String(v), 10));
    }
  }
  return keys;
}

function assetBelongsToChapter(asset, chapterKeySet, topicKeySet) {
  if (asset.chapterId != null && asset.chapterId !== "") {
    for (const k of chapterKeySet) {
      if (looseIdEquals(asset.chapterId, k)) return true;
    }
  }
  if (asset.topicId != null && asset.topicId !== "") {
    for (const k of topicKeySet) {
      if (looseIdEquals(asset.topicId, k)) return true;
    }
  }
  return false;
}

function mapVideoForClient(v, canAccessPro = false) {
  const isPro = Boolean(v?.isPro ?? v?.is_pro);
  const { fortspyKey: _fk, fortspy_key: _fks, ...safe } = v || {};
  if (isPro && !canAccessPro) {
    return {
      ...safe,
      isPro: true,
      isFree: false,
      isLocked: true,
      requiresPro: true,
      videoUrl: null,
      video_url: null,
      url: null,
      fortspyId: null,
      fortspy_id: null,
    };
  }
  return {
    ...safe,
    isPro,
    isFree: !isPro,
    isLocked: false,
    requiresPro: isPro,
    url: safe.videoUrl || safe.video_url || safe.url || "",
  };
}

function mapTestForClient(t, canAccessPro = false) {
  const isPro = Boolean(t?.isPro ?? t?.is_pro);
  if (isPro && !canAccessPro) {
    const { questions: _q, ...rest } = t || {};
    return {
      ...rest,
      isPro: true,
      isFree: false,
      isLocked: true,
      requiresPro: true,
      pdfUrl: null,
      pdf_url: null,
      url: null,
    };
  }
  return {
    ...t,
    isPro,
    isFree: !isPro,
    isLocked: false,
    requiresPro: isPro,
  };
}

function mapPdfForClient(p, canAccessPro = false) {
  const isPro = Boolean(p?.isPro ?? p?.is_pro);
  if (isPro && !canAccessPro) {
    return {
      ...p,
      isPro: true,
      isFree: false,
      isLocked: true,
      requiresPro: true,
      pdfUrl: null,
      pdf_url: null,
      url: null,
    };
  }
  return {
    ...p,
    isPro,
    isFree: !isPro,
    isLocked: false,
    requiresPro: isPro,
    url: p.pdfUrl || p.pdf_url || p.url || "",
  };
}

function dedupeMediaRows(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const id = row.id ?? row._id;
    if (id == null) {
      out.push(row);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}

async function loadSubjectMediaBundle(
  dbHelpers,
  subject,
  chapterIds,
  topicIds,
) {
  const smId = subject?.id ?? subject?._id;
  let allVideos = [];
  let allPdfs = [];
  let allTests = [];

  // Collect all IDs to search — the subject's own ID plus any matching study_material ID
  const idsToSearch = new Set();
  if (smId != null) idsToSearch.add(smId);
  if (
    typeof smId === "number" ||
    (typeof smId === "string" && /^\d+$/.test(String(smId)))
  ) {
    idsToSearch.add(parseInt(String(smId), 10));
  }
  // Also include original study_material IDs if this was resolved from study_materials
  if (subject?.studyMaterialNumericId != null) {
    idsToSearch.add(subject.studyMaterialNumericId);
    idsToSearch.add(String(subject.studyMaterialNumericId));
  }
  if (subject?.studyMaterialId != null) {
    idsToSearch.add(subject.studyMaterialId);
    idsToSearch.add(String(subject.studyMaterialId));
  }

  // Also find the matching study_material record (admin panel uses study_materials table)
  // This bridges the gap between the legacy subjects table and the admin study_materials table
  try {
    const allStudyMaterials = await getActiveStudyMaterials(dbHelpers);
    for (const sm of allStudyMaterials) {
      if (studyMaterialMatchesSubject(sm, subject, smId)) {
        const matchId = sm.id ?? sm._id;
        if (matchId != null) {
          idsToSearch.add(matchId);
          idsToSearch.add(String(matchId));
        }
      }
    }
  } catch {
    // Non-fatal — proceed with the subject's own ID only
  }

  // Fetch media for all matching IDs in parallel, then dedupe
  const fetchForIds = async (ids) => {
    try {
      const [vids, pdfs, tests] = await Promise.all([
        dbHelpers.find("subjectVideos", {
          studyMaterialId: { $in: ids },
          isActive: true,
        }),
        dbHelpers.find("subjectPdfs", {
          studyMaterialId: { $in: ids },
          isActive: true,
        }),
        dbHelpers.find("topicTests", {
          studyMaterialId: { $in: ids },
          isActive: true,
        }),
      ]);
      return { vids, pdfs, tests };
    } catch {
      return { vids: [], pdfs: [], tests: [] };
    }
  };

  // Media may also be linked directly to a chapter or topic of this subject.
  const fetchByLink = async (field, ids) => {
    if (!ids || ids.length === 0) return { vids: [], pdfs: [], tests: [] };
    try {
      const [vids, pdfs, tests] = await Promise.all([
        dbHelpers.find("subjectVideos", {
          [field]: { $in: ids },
          isActive: true,
        }),
        dbHelpers.find("subjectPdfs", {
          [field]: { $in: ids },
          isActive: true,
        }),
        dbHelpers.find("topicTests", { [field]: { $in: ids }, isActive: true }),
      ]);
      return { vids, pdfs, tests };
    } catch {
      return { vids: [], pdfs: [], tests: [] };
    }
  };

  const ids = [...new Set([...idsToSearch].map(String))];
  const linkResults = await Promise.all([
    ...(ids.length > 0 ? [fetchForIds(ids)] : []),
    fetchByLink("chapterId", chapterIds),
    fetchByLink("topicId", topicIds),
  ]);
  for (const { vids, pdfs, tests } of linkResults) {
    allVideos.push(...vids);
    allPdfs.push(...pdfs);
    allTests.push(...tests);
  }

  // Deduplicate by id
  allVideos = dedupeMediaRows(allVideos);
  allPdfs = dedupeMediaRows(allPdfs);
  allTests = dedupeMediaRows(allTests);

  // NOTE: subject_videos and subject_pdfs do NOT have a 'subject' text column.
  // Media is linked exclusively via study_material_id. The secondary subject-name
  // query that used to run here caused 'column "subject" does not exist' errors.

  return { allVideos, allPdfs, allTests };
}

async function resolveSubjectContent(
  dbHelpers,
  subject,
  { canAccessPro = false } = {},
) {
  const subjectId = subject?.id ?? subject?._id;
  if (subjectId == null) {
    return {
      units: [],
      chapters: [],
      topicCount: 0,
      allVideos: [],
      allPdfs: [],
      allTests: [],
    };
  }

  // Standalone study_materials (subject_id IS NULL) resolve chapters by studyMaterialId
  // so numeric IDs 1..4 never collide with subjects.id.
  const [allUnits, subjectChapters, materialChapters] =
    subject.isStandaloneStudyMaterial
      ? [
          [],
          [],
          await dbHelpers.find("chapters", {
            studyMaterialId: subject.studyMaterialId,
            isActive: true,
          }),
        ]
      : await Promise.all([
          dbHelpers.find("units", { subjectId, isActive: true }),
          dbHelpers.find("chapters", { subjectId, isActive: true }),
          subject.studyMaterialId != null
            ? dbHelpers.find("chapters", {
                studyMaterialId: subject.studyMaterialId,
                isActive: true,
              })
            : Promise.resolve([]),
        ]);

  const allChapters = dedupeMediaRows([
    ...(subjectChapters || []),
    ...(materialChapters || []),
  ]);

  const units = allUnits.filter(
    (u) => u.isDeleted !== true && u.is_deleted !== true,
  );

  const chapters = allChapters.filter(
    (c) => c.isDeleted !== true && c.is_deleted !== true,
  );

  const chapterIdCandidates = [
    ...new Set(
      chapters.flatMap((c) =>
        [c.id, c._id].filter((v) => v != null && v !== ""),
      ),
    ),
  ];
  const allTopics =
    chapterIdCandidates.length > 0
      ? await dbHelpers.find("topics", {
          chapterId: { $in: chapterIdCandidates },
          isActive: true,
        })
      : [];
  const topics = allTopics.filter(
    (t) => t.isDeleted !== true && t.is_deleted !== true,
  );

  const topicIds = topics
    .map((topic) => topic.id ?? topic._id)
    .filter((id) => id != null && id !== "");
  const media = await loadSubjectMediaBundle(
    dbHelpers,
    subject,
    chapterIdCandidates,
    topicIds,
  );
  const { allVideos, allPdfs, allTests } = media;

  // 1. Build Chapters
  const enrichedChapters = chapters
    .map((chapter) => {
      const chapterTopics = topics
        .filter(
          (t) =>
            looseIdEquals(t.chapterId, chapter.id) ||
            looseIdEquals(t.chapterId, chapter._id),
        )
        .sort(sortByOrderAndId);

      const chapterKeySet = collectKeySet(chapter);
      const topicKeySet = new Set();
      for (const t of chapterTopics) {
        for (const k of collectKeySet(t)) topicKeySet.add(k);
      }

      const parentIsPro = Boolean(subject?.isPro ?? subject?.is_pro);
      const videos = allVideos
        .filter((v) => assetBelongsToChapter(v, chapterKeySet, topicKeySet))
        .sort(sortByOrderAndId)
        .map((v) =>
          mapVideoForClient(
            parentIsPro ? { ...v, isPro: true } : v,
            canAccessPro,
          ),
        );
      const pdfs = allPdfs
        .filter((p) => assetBelongsToChapter(p, chapterKeySet, topicKeySet))
        .sort(sortByOrderAndId)
        .map((p) =>
          mapPdfForClient(
            parentIsPro ? { ...p, isPro: true } : p,
            canAccessPro,
          ),
        );
      const tests = allTests
        .filter((t) => assetBelongsToChapter(t, chapterKeySet, topicKeySet))
        .sort(sortByOrderAndId)
        .map((t) =>
          mapTestForClient(
            parentIsPro ? { ...t, isPro: true } : t,
            canAccessPro,
          ),
        );

      return {
        ...chapter,
        title: chapter.title || chapter.name,
        topics: chapterTopics,
        topicCount: chapterTopics.length,
        videoCount: videos.length,
        pdfCount: pdfs.length,
        testCount: tests.length,
        videosList: videos,
        pdfsList: pdfs,
        testsList: tests,
      };
    })
    .sort(sortByOrderAndId);

  // 2. Build Units
  const enrichedUnits = units
    .map((unit) => {
      const unitChapters = enrichedChapters.filter(
        (c) =>
          looseIdEquals(c.unitId, unit.id) || looseIdEquals(c.unitId, unit._id),
      );
      return {
        ...unit,
        chapters: unitChapters,
      };
    })
    .sort(sortByOrderAndId);

  // 3. Handle orphaned chapters (no unit match)
  const chaptersWithUnit = new Set(
    enrichedUnits.flatMap((u) => u.chapters).map((c) => c.id),
  );
  const orphanedChapters = enrichedChapters.filter(
    (c) => !chaptersWithUnit.has(c.id),
  );

  if (orphanedChapters.length > 0) {
    enrichedUnits.push({
      id: "general-unit",
      _id: "general-unit",
      name: "Additional Topics",
      slug: "additional-topics",
      chapters: orphanedChapters,
    });
  }

  return {
    units: enrichedUnits,
    chapters: enrichedChapters,
    topicCount: topics.length,
    ...media,
  };
}

function mapChapterSummary(chapter) {
  return {
    _id: chapter._id ?? chapter.id,
    id: chapter.id ?? chapter._id,
    title: chapter.title || chapter.name,
    description: chapter.description,
    videos:
      chapter.videoCount || chapter.videos || chapter.videosList?.length || 0,
    pdfs: chapter.pdfCount || chapter.pdfs || chapter.pdfsList?.length || 0,
    duration: chapter.duration || 0,
    order: chapter.orderIndex ?? chapter.order ?? 0,
    isActive: chapter.isActive,
    createdAt: chapter.createdAt,
    updatedAt: chapter.updatedAt,
  };
}

// @route   GET /api/study/:slugOrId
// @desc    Get study material by slug or ID with full hierarchy
// @access  Public (Pro assets gated via EntitlementService)
router.get(
  "/:slugOrId",
  optionalAuth,
  responseCache("study-material-detail", 300, { userScoped: true }),
  async (req, res) => {
    try {
      const { slugOrId } = req.params;
      const material = await findSubjectBySlugOrId(dbHelpers, slugOrId);

      if (!material) {
        return res.status(404).json({
          success: false,
          message: "Subject not found",
        });
      }

      const canAccessPro = EntitlementService.isPro(req.user);
      const resolvedContent = await resolveSubjectContent(dbHelpers, material, {
        canAccessPro,
      });
      const { allVideos, allPdfs, allTests, topicCount } = resolvedContent;
      const allChapters = resolvedContent.chapters;

      // Find media not matched to any chapter in the resolved hierarchy
      const matchedVideoIds = new Set(
        allChapters.flatMap((c) =>
          (c.videosList || []).map((v) => String(v.id ?? v._id)),
        ),
      );
      const matchedPdfIds = new Set(
        allChapters.flatMap((c) =>
          (c.pdfsList || []).map((p) => String(p.id ?? p._id)),
        ),
      );
      const matchedTestIds = new Set(
        allChapters.flatMap((c) =>
          (c.testsList || []).map((t) => String(t.id ?? t._id)),
        ),
      );

      // Filter out assets that belong to a chapter/topic outside this subject
      const subjectChapterKeys = new Set(
        allChapters.flatMap((c) => [...collectKeySet(c)]),
      );
      const subjectTopicKeys = new Set(
        allChapters.flatMap((c) =>
          (c.topics || []).flatMap((t) => [...collectKeySet(t)]),
        ),
      );

      const isTrulyUnmatched = (item) => {
        // If the item has a chapterId or topicId that points to an external chapter,
        // it belongs to another subject and must not pollute this subject's syllabus.
        const hasChapterId = item.chapterId != null && item.chapterId !== "";
        const hasTopicId = item.topicId != null && item.topicId !== "";
        if (
          hasChapterId &&
          !subjectChapterKeys.has(item.chapterId) &&
          !subjectChapterKeys.has(String(item.chapterId))
        ) {
          return false;
        }
        if (
          hasTopicId &&
          !subjectTopicKeys.has(item.topicId) &&
          !subjectTopicKeys.has(String(item.topicId))
        ) {
          return false;
        }
        return true;
      };

      const materialIsPro = Boolean(material?.isPro ?? material?.is_pro);
      const unmatchedVideos = allVideos
        .filter((v) => !matchedVideoIds.has(String(v.id ?? v._id)))
        .filter(isTrulyUnmatched)
        .map((v) =>
          mapVideoForClient(
            materialIsPro ? { ...v, isPro: true } : v,
            canAccessPro,
          ),
        );
      const unmatchedPdfs = allPdfs
        .filter((p) => !matchedPdfIds.has(String(p.id ?? p._id)))
        .filter(isTrulyUnmatched)
        .map((p) =>
          mapPdfForClient(
            materialIsPro ? { ...p, isPro: true } : p,
            canAccessPro,
          ),
        );
      const unmatchedTests = allTests
        .filter((t) => !matchedTestIds.has(String(t.id ?? t._id)))
        .filter(isTrulyUnmatched)
        .map((t) =>
          mapTestForClient(
            materialIsPro ? { ...t, isPro: true } : t,
            canAccessPro,
          ),
        );

      const hasUnmatched =
        unmatchedVideos.length > 0 ||
        unmatchedPdfs.length > 0 ||
        unmatchedTests.length > 0;

      // Build the synthetic "Additional Resources" chapter for unmatched media
      const generalChapter = hasUnmatched
        ? {
            id: "general",
            _id: "general",
            title: "Additional Resources",
            name: "Additional Resources",
            description: "Supplementary study material and extra video lessons",
            videoCount: unmatchedVideos.length,
            pdfCount: unmatchedPdfs.length,
            testCount: unmatchedTests.length,
            videosList: unmatchedVideos,
            pdfsList: unmatchedPdfs,
            testsList: unmatchedTests,
            topics: [],
            isExtra: true,
          }
        : null;

      const finalChapters = generalChapter
        ? [...allChapters, generalChapter]
        : allChapters;

      // Build the units array for the frontend, injecting the general chapter as an extra unit if needed
      let finalUnits = resolvedContent.units || [];
      if (generalChapter) {
        finalUnits = [
          ...finalUnits,
          {
            id: "general-unit",
            _id: "general-unit",
            name: "Additional Content",
            slug: "additional-content",
            chapters: [generalChapter],
            isExtra: true,
          },
        ];
      }

      // Build legacy `parts` wrapper from the units for backward compatibility
      const finalParts =
        finalUnits.length > 0
          ? [{ id: "main", name: null, units: finalUnits }]
          : [];

      const totalVideos =
        allChapters.reduce((sum, c) => sum + (c.videosList?.length || 0), 0) +
        (generalChapter?.videosList?.length || 0);
      const totalPdfs =
        allChapters.reduce((sum, c) => sum + (c.pdfsList?.length || 0), 0) +
        (generalChapter?.pdfsList?.length || 0);
      const totalTests =
        allChapters.reduce((sum, c) => sum + (c.testsList?.length || 0), 0) +
        (generalChapter?.testsList?.length || 0);

      const gatedMaterial = redactStudyMaterialForUser(material, canAccessPro);

      // Opt-in compact chapter representation. Keep the same resolver, access
      // decisions and sibling order as the legacy subject endpoint.
      if (
        typeof req.query.chapter === "string" &&
        req.query.chapter.length <= 180
      ) {
        const requested = req.query.chapter;
        const chapterIndex = finalChapters.findIndex((chapter, index) =>
          [chapter.slug, chapter._id, chapter.id, index].some(
            (identifier) =>
              identifier != null && String(identifier) === requested,
          ),
        );
        return res.json({
          success: true,
          data: {
            ...gatedMaterial,
            title: gatedMaterial.name || gatedMaterial.title,
            chapters: finalChapters.map((chapter, index) =>
              index === chapterIndex
                ? chapter
                : {
                    ...mapChapterSummary(chapter),
                    slug: chapter.slug,
                    isCompleted: chapter.isCompleted,
                    isExtra: chapter.isExtra,
                  },
            ),
          },
        });
      }

      // The subject page can reconstruct its two hierarchy aliases from the
      // canonical chapter array. Keep the legacy response for older clients.
      // This avoids serializing large note bodies and nested resources three times.
      const compactHierarchy = req.query.hierarchy === "references";
      const chapterIndexes = compactHierarchy
        ? new Map(finalChapters.map((chapter, index) => [chapter, index]))
        : null;
      const responseUnits = compactHierarchy
        ? finalUnits.map(({ chapters, ...unit }) => ({
            ...unit,
            chapterIndexes: chapters.map((chapter) =>
              chapterIndexes.get(chapter),
            ),
          }))
        : finalUnits;

      res.json({
        success: true,
        data: {
          ...gatedMaterial,
          title: gatedMaterial.name || gatedMaterial.title,
          topics: topicCount,
          chaptersCount: finalChapters.length,
          videos: totalVideos,
          pdf: totalPdfs,
          tests: totalTests,
          bg: (gatedMaterial.color || "#667eea") + "20",
          chapters: finalChapters, // flat list (used by fallback view)
          units: responseUnits,
          ...(compactHierarchy
            ? { hierarchyEncoding: "chapter-index-v1" }
            : { parts: finalParts }),
          // Subject-level lists for direct rendering
          videosList: allVideos.map((v) =>
            mapVideoForClient(
              materialIsPro ? { ...v, isPro: true } : v,
              canAccessPro,
            ),
          ),
          pdfsList: allPdfs.map((p) =>
            mapPdfForClient(
              materialIsPro ? { ...p, isPro: true } : p,
              canAccessPro,
            ),
          ),
          testsList: allTests.map((t) =>
            mapTestForClient(
              materialIsPro ? { ...t, isPro: true } : t,
              canAccessPro,
            ),
          ),
        },
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/videos/hierarchical
// @desc    Get all videos organized by subject-chapter-topic hierarchy
// @access  Public (Pro videos gated via EntitlementService)
router.get(
  "/videos/hierarchical",
  optionalAuth,
  responseCache("study-videos-hierarchical", 120, { userScoped: true }),
  async (req, res) => {
    try {
      const canAccessPro = EntitlementService.isPro(req.user);
      const scope = req.query.subject;
      if (
        scope !== undefined &&
        (typeof scope !== "string" || !scope.trim() || scope.length > 180)
      ) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid subject filter" });
      }
      const { rows: hierarchicalData } = await pool.query(
        `
      WITH active_subjects AS (
        SELECT id, name, slug, icon, color, description, sort_order
        FROM subjects WHERE is_active = true AND (is_deleted IS NOT TRUE)
          AND ($1::text IS NULL OR slug = $1 OR id::text = $1)
      ),
      active_chapters AS (
        SELECT c.id, c.title, c.slug, c.description,
               COALESCE(c.subject_id, sm.subject_id) AS subject_id,
               c.order_index
        FROM subject_chapters c
        LEFT JOIN study_materials sm ON sm.id = c.study_material_id
        WHERE c.is_active = true AND (c.is_deleted IS NOT TRUE)
          AND ($1 IS NULL OR COALESCE(c.subject_id, sm.subject_id) IN (SELECT id FROM active_subjects))
      ),
      active_topics AS (
        SELECT id, name, slug, description, subject_id, chapter_id, order_index
        FROM subject_topics WHERE is_active = true AND (is_deleted IS NOT TRUE)
          AND ($1 IS NULL OR chapter_id IN (SELECT id FROM active_chapters)
            OR subject_id IN (SELECT id FROM active_subjects))
      ),
      active_videos AS (
        SELECT id, title, slug, description, video_url, thumbnail, duration,
               order_index, is_pro, chapter_id, topic_id, created_at, public_id,
               fortspy_id, is_encrypted, encryption_type
        FROM subject_videos WHERE is_active = true AND (is_deleted IS NOT TRUE)
          AND ($1 IS NULL OR chapter_id IN (SELECT id FROM active_chapters)
            OR topic_id IN (SELECT id FROM active_topics))
      ),
      subject_stats AS (
        SELECT s.id AS subject_id, s.name, s.slug, s.icon, s.color, s.description, s.sort_order,
               (
                 SELECT COUNT(*)::int FROM active_videos v
                 LEFT JOIN active_chapters ch ON v.chapter_id = ch.id
                 LEFT JOIN active_topics tp ON v.topic_id = tp.id
                 WHERE ch.subject_id = s.id OR tp.subject_id = s.id
               ) AS total_videos
        FROM active_subjects s
      ),
      chapter_data AS (
        SELECT ch.subject_id,
               json_agg(
                 json_build_object(
                   'id', ch.id, '_id', ch.id, 'title', ch.title, 'slug', ch.slug,
                   'description', ch.description,
                   'videoCount', (
                     SELECT COUNT(*)::int FROM active_videos v WHERE v.chapter_id = ch.id
                   ),
                    'videos', (
                      SELECT COALESCE(json_agg(
                        json_build_object(
                          'id', v.id, '_id', v.id, 'publicId', v.public_id, 'title', v.title, 'slug', v.slug,
                          'description', v.description, 'videoUrl', v.video_url,
                          'thumbnail', v.thumbnail, 'duration', v.duration,
                          'isPro', v.is_pro, 'isFree', NOT v.is_pro,
                          'instructor', 'Expert Faculty', 'views', 0,
                          'createdAt', v.created_at,
                          'fortspyId', v.fortspy_id,
                          'isEncrypted', COALESCE(v.is_encrypted, false),
                          'encryptionType', COALESCE(v.encryption_type, 'AES-256-CTR')
                        ) ORDER BY v.order_index, v.id
                      ), '[]'::json)
                       FROM active_videos v WHERE v.chapter_id = ch.id AND v.topic_id IS NULL
                    ),
                   'topics', (
                     SELECT COALESCE(json_agg(
                       json_build_object(
                         'id', tp.id, '_id', tp.id, 'title', tp.name, 'slug', tp.slug,
                         'description', tp.description,
                         'videoCount', (
                           SELECT COUNT(*)::int FROM active_videos v WHERE v.topic_id = tp.id
                         ),
                          'videos', (
                            SELECT COALESCE(json_agg(
                              json_build_object(
                                'id', v.id, '_id', v.id, 'publicId', v.public_id, 'title', v.title, 'slug', v.slug,
                                'description', v.description, 'videoUrl', v.video_url,
                                'thumbnail', v.thumbnail, 'duration', v.duration,
                                'isPro', v.is_pro, 'isFree', NOT v.is_pro,
                                'instructor', 'Expert Faculty', 'views', 0,
                                'createdAt', v.created_at,
                                'fortspyId', v.fortspy_id,
                                'isEncrypted', COALESCE(v.is_encrypted, false),
                                'encryptionType', COALESCE(v.encryption_type, 'AES-256-CTR')
                              ) ORDER BY v.order_index, v.id
                            ), '[]'::json)
                            FROM active_videos v WHERE v.topic_id = tp.id
                          )
                       ) ORDER BY tp.order_index, tp.id
                     ), '[]'::json)
                     FROM active_topics tp WHERE tp.chapter_id = ch.id
                   )
                 ) ORDER BY ch.order_index, ch.id
               ) AS chapters_json
        FROM active_chapters ch
        WHERE EXISTS (SELECT 1 FROM active_videos v WHERE v.chapter_id = ch.id)
           OR EXISTS (
             SELECT 1 FROM active_topics tp
             WHERE tp.chapter_id = ch.id
               AND EXISTS (SELECT 1 FROM active_videos v WHERE v.topic_id = tp.id)
           )
        GROUP BY ch.subject_id
      ),
      unassigned_data AS (
        SELECT COALESCE(ch.subject_id, tp.subject_id) AS subject_id,
                json_agg(
                  json_build_object(
                    'id', v.id, '_id', v.id, 'publicId', v.public_id, 'title', v.title, 'slug', v.slug,
                    'description', v.description, 'videoUrl', v.video_url,
                    'thumbnail', v.thumbnail, 'duration', v.duration,
                    'isPro', v.is_pro, 'isFree', NOT v.is_pro,
                    'instructor', 'Expert Faculty', 'views', 0,
                    'createdAt', v.created_at,
                    'fortspyId', v.fortspy_id,
                    'isEncrypted', COALESCE(v.is_encrypted, false),
                    'encryptionType', COALESCE(v.encryption_type, 'AES-256-CTR')
                  ) ORDER BY v.order_index, v.id
                ) AS unassigned_json
        FROM active_videos v
        LEFT JOIN active_chapters ch ON v.chapter_id = ch.id
        LEFT JOIN active_topics tp ON v.topic_id = tp.id
        WHERE v.chapter_id IS NULL AND v.topic_id IS NULL
        GROUP BY COALESCE(ch.subject_id, tp.subject_id)
      )
      SELECT json_agg(
        json_build_object(
          'id', ss.subject_id, '_id', ss.subject_id, 'title', ss.name, 'slug', ss.slug,
          'icon', ss.icon, 'color', ss.color, 'description', ss.description,
          'totalVideos', ss.total_videos,
          'chapters', COALESCE(cd.chapters_json, '[]'::json),
          'unassignedVideos', COALESCE(ud.unassigned_json, '[]'::json)
        ) ORDER BY ss.sort_order, ss.name
      ) AS data
      FROM subject_stats ss
      LEFT JOIN chapter_data cd ON cd.subject_id = ss.subject_id
      LEFT JOIN unassigned_data ud ON ud.subject_id = ss.subject_id
    `,
        [scope?.trim() || null],
      );

      const rawResult = hierarchicalData[0]?.data || [];
      const gateVideos = (list) =>
        Array.isArray(list)
          ? list.map((v) => mapVideoForClient(v, canAccessPro))
          : [];
      const result = rawResult.map((subj) => ({
        ...subj,
        chapters: Array.isArray(subj.chapters)
          ? subj.chapters.map((ch) => ({
              ...ch,
              videos: gateVideos(ch.videos),
              topics: Array.isArray(ch.topics)
                ? ch.topics.map((tp) => ({
                    ...tp,
                    videos: gateVideos(tp.videos),
                  }))
                : [],
            }))
          : [],
        unassignedVideos: gateVideos(subj.unassignedVideos),
      }));

      res.json({
        success: true,
        count: result.length,
        data: result,
      });
    } catch (error) {
      logger.error("Error fetching hierarchical videos:", error);
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/study/:slugOrId/chapters
// @desc    Get chapters for a subject by slug or ID
router.get(
  "/:slugOrId/chapters",
  responseCache("study-material-chapters", 300, { userScoped: false }),
  async (req, res) => {
    try {
      const { slugOrId } = req.params;
      const material = await findSubjectBySlugOrId(dbHelpers, slugOrId);

      if (!material) {
        return res.status(404).json({
          success: false,
          message: "Study material not found",
        });
      }

      const resolvedContent = await resolveSubjectContent(dbHelpers, material);
      const chapters = resolvedContent.chapters;

      res.json({
        success: true,
        count: chapters.length,
        data: chapters.map(mapChapterSummary),
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

export { invalidateStudyCaches };
export default router;
