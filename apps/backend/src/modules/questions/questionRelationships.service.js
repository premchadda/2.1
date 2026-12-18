import { resolveAssetAccessUrl } from "../../infrastructure/storage/storageProvider.js";
import { getTestQuestionPlacementSql } from "../tests/questionPlacements.js";

const placement = getTestQuestionPlacementSql("link.test_id");

const taxonomyValue = (id, title) =>
  id == null ? null : { id, title: title ?? null };

const accessibleUrl = (url) =>
  typeof url === "string" && /^(?:https?:\/\/|\/(?!\/))/i.test(url)
    ? url
    : null;

const comparableText = (text) =>
  typeof text === "string"
    ? text.normalize("NFKC").replace(/\s+/g, " ").trim()
    : "";

function describeRelationship(row) {
  if (row.isAnchor) return "anchor";
  if (row.sameOccurrence) return "official_revision";
  const anchor = comparableText(row.anchorText);
  const related = comparableText(row.relatedText);
  if (!anchor || !related || row.hasAssets) return "family_variant";
  if (anchor === related && row.sameOptions && row.sameType && row.sameHindi)
    return "content_match";
  if (
    anchor !== related &&
    anchor.replace(/\p{Number}+/gu, "#") ===
      related.replace(/\p{Number}+/gu, "#")
  )
    return "numeric_variant_candidate";
  return "family_variant";
}

async function readIdentityGraph(db, questionId) {
  const emptyGraph = { families: [], variants: [] };
  try {
    const { rows: available } = await db.query(
      "SELECT to_regclass('public.official_question_occurrence_revisions') IS NOT NULL AS enabled",
    );
    if (!available[0]?.enabled)
      return { ...emptyGraph, identityGraphStatus: "not_configured" };

    const { rows } = await db.query(
      `SELECT family.id AS "familyId", family.title AS "familyTitle",
              variant.id, variant.question_id AS "questionId",
              source.id AS "occurrenceId", source.paper_key AS "officialPaperId",
              source.question_key AS "officialQuestionId", history.revision AS "officialRevision",
              history.test_id AS "testId", history.source_position AS "sourcePosition",
              (variant.id = own.id) AS "isAnchor",
              (history.occurrence_id = own_history.occurrence_id) AS "sameOccurrence",
              anchor.question_text AS "anchorText",
              member.question_text AS "relatedText",
              (anchor.options = member.options
                AND anchor.options IS NOT NULL AND member.options IS NOT NULL) AS "sameOptions",
              (anchor.type IS NOT DISTINCT FROM member.type) AS "sameType",
              (anchor.question_text_hi IS NOT DISTINCT FROM member.question_text_hi
                AND anchor.options_hi IS NOT DISTINCT FROM member.options_hi) AS "sameHindi",
              (anchor.image_asset_id IS NOT NULL OR member.image_asset_id IS NOT NULL
               OR anchor.passage_id IS NOT NULL OR member.passage_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM question_assets qa WHERE qa.question_id IN (anchor.id, member.id))) AS "hasAssets",
              member.difficulty AS difficulty, t.title AS "testTitle"
       FROM public.question_variants own
       JOIN public.question_families family ON family.id = own.family_id
       JOIN public.question_variants variant ON variant.family_id = family.id
       JOIN public.questions anchor ON anchor.id = own.question_id
       LEFT JOIN public.questions member ON member.id = variant.question_id
       LEFT JOIN public.official_question_occurrence_revisions own_history ON own_history.variant_id = own.id
       LEFT JOIN public.official_question_occurrence_revisions history ON history.variant_id = variant.id
       LEFT JOIN public.official_question_occurrences source ON source.id = history.occurrence_id
       LEFT JOIN public.tests t ON t.id = history.test_id
       WHERE own.question_id = $1 AND (member.id IS NULL OR NOT COALESCE(member.is_deleted, false))
       ORDER BY (variant.id = own.id) DESC, history.revision DESC NULLS LAST, variant.id
       LIMIT 51`,
      [questionId],
    );
    const sampleRows = rows.slice(0, 50);
    const familyMap = new Map();
    for (const row of sampleRows) {
      if (
        row.isAnchor &&
        row.familyId != null &&
        !familyMap.has(row.familyId)
      ) {
        familyMap.set(row.familyId, {
          id: row.familyId,
          title: row.familyTitle,
        });
      }
    }
    for (const row of sampleRows) {
      if (row.familyId != null && !familyMap.has(row.familyId)) {
        familyMap.set(row.familyId, {
          id: row.familyId,
          title: row.familyTitle,
        });
      }
    }
    return {
      identityGraphStatus: "ready",
      families: Array.from(familyMap.values()),
      identityGraphTruncated: rows.length > 50,
      variants: sampleRows.map((row) => ({
        id: row.id,
        familyId: row.familyId,
        questionId: row.questionId,
        occurrenceId: row.occurrenceId,
        officialPaperId: row.officialPaperId,
        officialQuestionId: row.officialQuestionId,
        officialRevision: row.officialRevision,
        testId: row.testId,
        testTitle: row.testTitle,
        sourcePosition: row.sourcePosition,
        difficulty: row.difficulty,
        questionExcerpt: comparableText(row.relatedText)
          .replace(/<[^>]*>/g, " ")
          .slice(0, 240),
        relationshipType: describeRelationship(row),
      })),
    };
  } catch {
    // Keep origin, taxonomy and placements usable, without reporting a failed
    // family lookup as proof that no connections exist.
    return { ...emptyGraph, identityGraphStatus: "unavailable" };
  }
}

export async function readQuestionRelationships(db, question) {
  const questionId = question.id ?? question._id;
  const imageAssetId = question.imageAssetId ?? question.image_asset_id;
  const source = question.sourceConfig ?? question.source_config;
  const origin = {
    officialPaperId: source?.officialPaperId ?? null,
    officialQuestionId: source?.officialQuestionId ?? null,
    officialRevision: source?.officialRevision ?? null,
    externalQuestionId:
      (question.externalQuestionId ?? question.external_question_id) || null,
    importedFrom: (question.importedFrom ?? question.imported_from) || null,
  };
  const [
    taxonomy,
    placements,
    primaryAsset,
    linkedAssets,
    revisions,
    deliveryRevisions,
    identity,
  ] = await Promise.all([
    db.query(
      `SELECT COALESCE(q.subject_id, CASE WHEN q.subject IS NOT NULL AND q.subject::text ~ '^[0-9]+$' THEN q.subject::text::int END) AS subject_id,
              s.name AS subject_title, q.chapter_id, c.title AS chapter_title,
              q.topic_id, t.name AS topic_title, q.subtopic_id, st.name AS subtopic_title
       FROM questions q
       LEFT JOIN subjects s ON s.id = COALESCE(q.subject_id, CASE WHEN q.subject IS NOT NULL AND q.subject::text ~ '^[0-9]+$' THEN q.subject::text::int END)
       LEFT JOIN subject_chapters c ON c.id = q.chapter_id
       LEFT JOIN subject_topics t ON t.id = q.topic_id
       LEFT JOIN subject_subtopics st ON st.id = q.subtopic_id
       WHERE q.id = $1`,
      [questionId],
    ),
    db.query(
      `WITH links AS (
         SELECT DISTINCT test_id FROM test_questions WHERE question_id = $1

       )
       SELECT link.test_id AS "testId", t.title AS "testTitle",
              ${placement.sectionId} AS "sectionId", s.name AS "sectionTitle",
              ${placement.number} AS "questionNumber", ${placement.order} AS "orderIndex",
              COALESCE(tq.marks, q.marks) AS marks,
              COALESCE(tq.negative_marks, q.negative_marks) AS "negativeMarks",
              'junction' AS source,
              CASE WHEN COALESCE(t.is_deleted, false) OR COALESCE(tq.is_deleted, false)
                     OR NOT COALESCE(tq.is_active, true) THEN 'retired' ELSE 'active' END AS status,
              (${placement.filter}) AND t.is_active = true AND NOT COALESCE(t.is_deleted, false)
                AND (t.status IS NULL OR t.status IN ('published', 'active')
                     OR (t.is_live = true AND t.status = 'live')) AS "isDeliverable"
       FROM links link
       JOIN questions q ON q.id = $1
       JOIN tests t ON t.id = link.test_id
       ${placement.join}
       LEFT JOIN test_sections s ON s.id = ${placement.sectionId}
       ORDER BY link.test_id, "orderIndex"`,
      [questionId],
    ),
    imageAssetId == null
      ? { rows: [] }
      : db.query("SELECT * FROM assets WHERE id = $1", [imageAssetId]),
    db.query(
      `SELECT id, asset_type AS type, asset_url AS url, display_order AS "displayOrder"
       FROM question_assets WHERE question_id = $1 ORDER BY display_order, id`,
      [questionId],
    ),
    db.query(
      `SELECT id, version_number AS "versionNumber", is_current AS "isCurrent", created_at AS "createdAt"
       FROM question_versions WHERE question_id = $1 ORDER BY version_number DESC LIMIT 50`,
      [questionId],
    ),
    db.query(
      `SELECT question_version_id AS "questionVersionId",
              metadata->>'questionRevisionId' AS "questionRevisionId",
              metadata->>'answerKeyRevisionId' AS "answerKeyRevisionId", MAX(created_at) AS "lastUsedAt"
       FROM attempt_question_snapshots
       WHERE question_id = $1
         AND (question_version_id IS NOT NULL OR metadata ? 'questionRevisionId')
       GROUP BY 1, 2, 3 ORDER BY "lastUsedAt" DESC LIMIT 25`,
      [questionId],
    ),
    readIdentityGraph(db, questionId),
  ]);
  const row = taxonomy.rows[0] ?? {};
  const assets = linkedAssets.rows.map((asset) => ({
    ...asset,
    url: accessibleUrl(asset.url),
    source: "question-assets",
    publicId: null,
    mimeType: null,
    version: null,
    checksum: null,
  }));
  if (imageAssetId != null) {
    const asset = primaryAsset.rows[0];
    assets.unshift({
      id: imageAssetId,
      publicId: asset?.public_id_uuid ?? asset?.public_id ?? null,
      url: accessibleUrl(resolveAssetAccessUrl(asset)),
      mimeType: asset?.mime_type ?? asset?.type ?? null,
      version: asset?.metadata?.version ?? null,
      checksum: asset?.metadata?.sha256 ?? asset?.metadata?.checksum ?? null,
      status: !asset
        ? "unresolved"
        : asset.is_active === false
          ? "inactive"
          : "active",
      source: "image-asset",
    });
  }

  return {
    questionId,
    publicId:
      question.publicIdUuid ??
      question.public_id_uuid ??
      question.publicId ??
      question.public_id ??
      null,
    occurrence: Object.values(origin).some((value) => value !== null)
      ? origin
      : null,
    classification: {
      subject: taxonomyValue(row.subject_id, row.subject_title),
      chapter: taxonomyValue(row.chapter_id, row.chapter_title),
      topic: taxonomyValue(row.topic_id, row.topic_title),
      subtopic: taxonomyValue(row.subtopic_id, row.subtopic_title),
    },
    placements: placements.rows,
    assets,
    revisions: revisions.rows,
    deliveryRevisions: deliveryRevisions.rows,
    ...identity,
  };
}
