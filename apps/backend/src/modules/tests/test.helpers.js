import {
  classifyCatalogTest,
  isComingSoonAnnouncement,
  toAnnouncementDTO,
} from "./publicCatalogCounts.js";
import { normalizeReservationCategory } from "../../shared/utils/reservationCategory.js";
import { getReviewSpeedGuidance } from "../../shared/utils/reviewSpeedGuidance.js";
import { createHash } from "node:crypto";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { emitDomainEvent } from "../../infrastructure/events/eventBus.js";
import * as assetStorage from "../../infrastructure/storage/storageProvider.js";
import { nullIfEmpty } from "../../services/core/common.js";
import { rankPredictionService } from "../../services/core/index.js";
import { idsMatch } from "../../shared/utils/db-utils.js";
import {
  findEntityByIdentifier,
  getInternalId,
} from "../../shared/utils/identifier-utils.js";
import { getPublicResponseId } from "../../shared/utils/public-id-response.js";
import { readTestContentByPath } from "../../services/import/testContentStorage.js";
import {
  getQuestionResponseType,
  getQuestionType,
  getStoredResponseKey,
  normalizeScorerOption,
  resolveNegativeMarking,
  resolveQuestionMarks,
} from "../../shared/utils/scoreAttempt.js";
import {
  testQuestionPlacementFilter,
  testQuestionPlacementJoin,
  testQuestionNumber,
  testQuestionDisplayOrder,
  testQuestionSectionId,
} from "./questionPlacements.js";

import {
  getQuestionCorrectOptionIds,
  getQuestionOptionIds,
  getQuestionOptions,
  getQuestionSourceIdentity,
  sanitizeOptions,
} from "../questions/questionOptionIdentity.js";
import {
  getSectionAllotments,
  resolveTimingPolicy,
} from "../../shared/utils/timingPolicy.js";
import logger from "../../infrastructure/logger/logger.js";
import {
  artifactWriteEnabled,
  artifactManifest,
  registerRevisionArtifact,
  readRevisionArtifactRows,
  artifactError,
  validArtifactIdentity,
} from "./revisionArtifact.js";

export {
  getQuestionCorrectOptionIds,
  getQuestionOptionIds,
  getQuestionOptions,
  sanitizeOptions,
};

const { resolveAssetAccessUrl } = assetStorage;

// Per-section timer validation (anti-tampering)
// Allowed slack (seconds) on top of a section's allotted time to absorb latency/rounding.
export const SECTION_TIME_TOLERANCE = 10;

// Mirrors the frontend subject->section bucket normalization used to key sectionTimers.
// Used only to map server-side section names onto the same keys the client reports;
// the allotted *time* is always taken from the server test_sections config, never the client.
export const SUBJECT_TO_SECTION = {
  "General Knowledge": "GK",
  "General Awareness": "GK",
  "Current Affairs": "GK",
  Mathematics: "Math",
  "Quantitative Aptitude": "Math",
  Arithmetic: "Math",
  "Advanced Math": "Math",
  Reasoning: "Reasoning",
  "Logical Reasoning": "Reasoning",
  "Analytical Reasoning": "Reasoning",
  English: "English",
  "English Comprehension": "English",
  "General Science": "Science",
  Physics: "Science",
  Chemistry: "Science",
  Biology: "Science",
};

// Build a map of normalizedSectionKey -> allotted seconds from the server test_sections config.
export const buildSectionTimeLimits = (sections) => {
  const limits = {};
  for (const section of sections || []) {
    const name = section.name || section.subject;
    if (!name) continue;
    const key = SUBJECT_TO_SECTION[name] || name;
    const timeLimit = Number(section.time_limit ?? section.timeLimit ?? 0);
    const durationSec = (Number(section.duration ?? 0) || 0) * 60;
    const allotted = timeLimit > 0 ? timeLimit : durationSec;
    if (allotted <= 0) continue;
    // Multiple sections may normalize to the same key; sum their allotted time so a
    // legitimate submission that spans several sections is never falsely rejected.
    limits[key] = (limits[key] || 0) + allotted;
    if (key !== name) {
      limits[name] = (limits[name] || 0) + allotted;
    }
  }
  return limits;
};

// Fetch the authoritative per-section config for a test from test_sections.
export const fetchTestSectionLimits = async (testId) => {
  const result = await dbHelpers.query(
    `SELECT id, name, parent_id, component_level, duration, time_limit
     FROM test_sections WHERE test_id = $1`,
    [testId],
  );
  const rows = result?.rows || [];
  const { allotments } = getSectionAllotments(rows, 0, "sectional");
  const configured = Object.fromEntries(
    Object.entries(allotments).filter(([, seconds]) => Number(seconds) > 0),
  );
  // Fall back to the legacy name-mapped limits when no hierarchy/time exists.
  return Object.keys(configured).length
    ? configured
    : buildSectionTimeLimits(rows);
};

// Fetch questions for a specific test from DB directly (avoids full-table scan)
export const fetchQuestionsByTestId = async (testId, db = dbHelpers.pool) => {
  const sectionId = testQuestionSectionId;
  const result = await db.query(
    `SELECT q.*,
            ${testQuestionNumber} AS question_number,
            ${testQuestionDisplayOrder} AS order_index,
            ${sectionId} AS section_id,
            COALESCE(tq.marks, q.marks) AS marks,
            COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks,
            ts.name AS section_name,
            ts.display_order AS section_order,
            ts.path AS section_path,
            ts.component_level AS section_level,
            version.id AS question_version_id,
            version.version_number AS question_version_number,
            p.content AS passage_content,
            p.content_hi AS passage_content_hi,
            p.title AS passage_title,
            pb.blank_keys AS passage_blanks
     FROM questions q
     ${testQuestionPlacementJoin}
     LEFT JOIN passages p
       ON p.id = q.passage_id AND COALESCE(p.is_active, true)
     LEFT JOIN test_sections ts
       ON ts.id = ${sectionId} AND (ts.test_id IS NULL OR ts.test_id = $1)
     LEFT JOIN LATERAL (
       SELECT id, version_number FROM question_versions
       WHERE question_id = q.id AND is_current = true
       ORDER BY version_number DESC LIMIT 1
     ) version ON true
     LEFT JOIN LATERAL (
       SELECT ARRAY_AGG(
         blank_key
         ORDER BY NULLIF(regexp_replace(blank_key, '[^0-9]', '', 'g'), '')::int NULLS LAST, blank_key
       ) AS blank_keys
       FROM passage_blanks
       WHERE passage_id = q.passage_id
     ) pb ON q.passage_id IS NOT NULL
     WHERE ${testQuestionPlacementFilter}
     ORDER BY ${testQuestionDisplayOrder} NULLS LAST, ${testQuestionNumber} NULLS LAST, q.id`,
    [testId],
  );

  return result.rows.map((row) => {
    const camel = dbHelpers.toCamel(row);
    if (row.section_name) camel.section = row.section_name;
    else if (String(row.test_id) !== String(testId)) camel.section = null;
    if (row.section_path) {
      camel.sectionPath = row.section_path;
      camel.section_path = row.section_path;
    }
    if (row.section_level) {
      camel.sectionLevel = row.section_level;
      camel.section_level = row.section_level;
    }
    if (row.passage_content) {
      camel.passage = row.passage_content;
      camel.passageTitle = row.passage_title;
    }
    if (row.passage_content_hi) {
      camel.passageHi = row.passage_content_hi;
      camel.passage_hi = row.passage_content_hi;
    }
    return camel;
  });
};

// Fetch questions from JSON file (for json-file content source)
export const fetchQuestionsFromJsonFile = async (test) => {
  const contentPath = test.contentPath || test.content_path;
  if (!contentPath) {
    throw new Error(
      "Test has content_source=json-file but no content_path set",
    );
  }
  const content = await readTestContentByPath(contentPath, getInternalId(test));
  const questions = [];
  // Shared passages keyed by import-local key (parity with DB-backed tests).
  const passageByKey = new Map();
  for (const p of content.passages || []) {
    const key = p?.id ?? p?.key;
    if (key != null && typeof p?.content === "string") {
      passageByKey.set(String(key), p);
    }
  }
  for (const section of content.sections || []) {
    const sectionPassage =
      typeof section.passage === "string" && section.passage.trim()
        ? {
            content: section.passage,
            contentHi: section.passageHi ?? section.passage_hi ?? null,
            title: section.passageTitle || null,
          }
        : section.passageKey != null
          ? passageByKey.get(String(section.passageKey)) || null
          : null;
    for (const q of section.questions || []) {
      const qPassage =
        (q.passageKey != null
          ? passageByKey.get(String(q.passageKey))
          : null) ||
        (typeof q.passage === "string" && q.passage.trim()
          ? {
              content: q.passage,
              contentHi: q.passageHi ?? q.passage_hi ?? null,
              title: q.passageTitle || null,
            }
          : sectionPassage);
      questions.push({
        id: q.id,
        externalQuestionId: q.externalQuestionId,
        questionText: q.questionText,
        question_text: q.questionText,
        questionTextHi: q.questionTextHi,
        question_text_hi: q.questionTextHi,
        options: q.options,
        optionsHi: q.optionsHi,
        options_hi: q.optionsHi,
        correctOption:
          q.correctOption ??
          q.correct_option ??
          q.correct_option_id ??
          q.correctOptionId ??
          q.correctAnswer ??
          q.correct_answer ??
          null,
        correct_option:
          q.correctOption ??
          q.correct_option ??
          q.correct_option_id ??
          q.correctOptionId ??
          q.correctAnswer ??
          q.correct_answer ??
          null,
        correctAnswer:
          q.correctOption ??
          q.correct_option ??
          q.correct_option_id ??
          q.correctOptionId ??
          q.correctAnswer ??
          q.correct_answer ??
          null,
        explanation: q.explanation,
        explanationHi: q.explanationHi,
        explanation_hi: q.explanationHi,
        directions: q.directions || null,
        directionsHi: q.directionsHi ?? q.directions_hi ?? null,
        directions_hi: q.directionsHi ?? q.directions_hi ?? null,
        questionFormat:
          q.questionFormat ?? q.question_format ?? q.format ?? null,
        question_format:
          q.questionFormat ?? q.question_format ?? q.format ?? null,
        passage: qPassage?.content ?? null,
        passageText: qPassage?.content ?? null,
        passageHi: qPassage?.contentHi ?? qPassage?.content_hi ?? null,
        passage_hi: qPassage?.contentHi ?? qPassage?.content_hi ?? null,
        passageTitle: qPassage?.title ?? null,
        passageId:
          Number.isInteger(Number(q.passageId)) && q.passageId != null
            ? Number(q.passageId)
            : null,
        optionIds: q.optionIds ?? q.option_ids ?? null,
        option_ids: q.optionIds ?? q.option_ids ?? null,
        correctOptionIds: q.correctOptionIds ?? q.correct_option_ids ?? null,
        correct_option_ids: q.correctOptionIds ?? q.correct_option_ids ?? null,
        difficulty: q.difficulty,
        marks: q.marks,
        negativeMarks: q.negativeMarks,
        negative_marks: q.negativeMarks,
        type: getQuestionType(q),
        section: section.name,
        subjectId: q.subjectId,
        subject_id: q.subjectId,
        chapterId: q.chapterId,
        chapter_id: q.chapterId,
        topicId: q.topicId,
        topic_id: q.topicId,
        subtopicId: q.subtopicId,
        subtopic_id: q.subtopicId,
        tags: q.tags || [],
        estimatedTime: q.estimatedTime,
        estimated_time: q.estimatedTime,
        questionNumber: q.questionNumber,
        question_number: q.questionNumber,
        testId: content.testId,
        test_id: content.testId,
        sourceConfig: q.sourceConfig ?? q.source,
        moduleName:
          q.moduleName ??
          q.module_name ??
          (q.sourceConfig ?? q.source)?.moduleName ??
          (q.sourceConfig ?? q.source)?.module_name ??
          null,
        moduleNumber:
          q.moduleNumber ??
          q.module_number ??
          (q.sourceConfig ?? q.source)?.moduleNumber ??
          (q.sourceConfig ?? q.source)?.module_number ??
          null,
        ...getReviewSpeedGuidance(q),
        imageAssetId: q.imageAssetId ?? q.image_asset_id,
        imageUrl: q.imageUrl ?? q.image_url ?? q.image,
        isActive: true,
        is_active: true,
      });
    }
  }
  return questions;
};

const camelizeSnapshotRow = (row) => {
  if (!row || typeof row !== "object") return row;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value;
    const camelKey = key.replace(/(?!^)_([a-z])/g, (_, ch) => ch.toUpperCase());
    out[camelKey] = value;
    if (key === "id") out._id = value;
  }
  return out;
};

/**
 * Reconstruct question rows directly from an immutable published test_revisions
 * snapshot so draft edits to live questions, placements, or sections cannot leak.
 */
export const extractQuestionsFromRevisionSnapshot = (revision) => {
  const snap =
    revision?.snapshot && typeof revision.snapshot === "object"
      ? revision.snapshot
      : null;
  if (!snap || !Array.isArray(snap.placements)) return [];

  const sectionById = new Map(
    (Array.isArray(snap.sections) ? snap.sections : [])
      .filter((s) => s && s.id != null)
      .map((s) => [String(s.id), s]),
  );

  return snap.placements.map((row, sourcePlacementOrdinal) => {
    const camel = camelizeSnapshotRow(row);
    const qId = row.question_id ?? row.id ?? camel.id;
    camel.id = qId;
    camel._id = qId;
    camel.questionId = qId;
    camel.question_id = qId;
    if (artifactWriteEnabled())
      camel.sourcePlacementOrdinal = sourcePlacementOrdinal;

    const sec =
      row.section_id != null ? sectionById.get(String(row.section_id)) : null;
    if (sec?.name || row.section_name) {
      camel.section = sec?.name ?? row.section_name;
    }
    if (sec?.path || row.section_path) {
      camel.sectionPath = sec?.path ?? row.section_path;
      camel.section_path = camel.sectionPath;
    }
    if (sec?.component_level || row.section_level) {
      camel.sectionLevel = sec?.component_level ?? row.section_level;
      camel.section_level = camel.sectionLevel;
    }
    if (sec?.display_order != null || row.section_order != null) {
      camel.sectionOrder = sec?.display_order ?? row.section_order;
      camel.section_order = camel.sectionOrder;
    }

    if (row.passage_content) {
      camel.passage = row.passage_content;
      camel.passageTitle = row.passage_title ?? null;
    }
    if (row.passage_content_hi) {
      camel.passageHi = row.passage_content_hi;
      camel.passage_hi = row.passage_content_hi;
    }
    return camel;
  });
};

// Unified question fetcher — uses pinned revision snapshot when available,
// otherwise picks DB or JSON based on test.content_source
export const fetchTestQuestions = async (test, db, options = {}) => {
  const revision = options?.revision;
  const snapshot =
    revision?.snapshot && typeof revision.snapshot === "object"
      ? revision.snapshot
      : null;
  const effectiveTest = snapshot?.test
    ? { ...test, ...camelizeSnapshotRow(snapshot.test) }
    : test;
  const source = effectiveTest.contentSource || effectiveTest.content_source;
  if (
    snapshot &&
    Array.isArray(snapshot.placements) &&
    (source !== "json-file" || snapshot.placements.length > 0)
  ) {
    return extractQuestionsFromRevisionSnapshot(revision);
  }
  if (source === "json-file") {
    return fetchQuestionsFromJsonFile(effectiveTest);
  }
  return fetchQuestionsByTestId(getInternalId(effectiveTest), db);
};

export const fetchAttemptSnapshotQuestions = async (
  attemptId,
  db = dbHelpers.pool,
  {
    gradingOnly = false,
    deliveryOnly = false,
    artifactHash = null,
    artifactExpected = false,
    artifactPinKnown = false,
    ownerId,
    testId,
  } = {},
) => {
  if (!attemptId) return [];
  let compactDetected = Boolean(artifactHash || artifactExpected);
  try {
    const requireIdentity = () => {
      if (!validArtifactIdentity(ownerId) || !validArtifactIdentity(testId))
        throw artifactError();
    };
    if (compactDetected) requireIdentity();
    const readArtifact = async () => {
      compactDetected = true;
      requireIdentity();
      const frozen = await readRevisionArtifactRows(
        db,
        attemptId,
        artifactHash,
        { deliveryOnly, ownerId, testId },
      );
      return mapAttemptSnapshotRows(
        frozen.questions,
        new Map(frozen.passages.map((p) => [p.passage_key, p])),
        new Map(),
        false,
      );
    };
    if (!gradingOnly && (artifactHash || artifactExpected))
      return await readArtifact();
    // Migration 195 is staging-only. On the production-compatible schema
    // the ordinal column does not exist; an unknown schema/pin must read it
    // through a row-to-JSON projection (missing keys return NULL), not
    // directly reference an optional column. Once the attempt row proves
    // the staging schema, retain the inexpensive indexed/direct projection.
    const ordinalProjection =
      artifactHash || artifactPinKnown
        ? "aqs.content_ordinal"
        : "(to_jsonb(aqs)->>'content_ordinal')::int AS content_ordinal";
    const querySql = gradingOnly
      ? `SELECT aqs.id,
                aqs.attempt_id,
                aqs.question_id,
                aqs.question_version_id,
                aqs.question_number,
                aqs.order_index,
                ${ordinalProjection},
                ${artifactHash ? "ar.question_count AS artifact_question_count," : ""}
                CASE
                  WHEN aqs.metadata->>'snapshotFormat' = '2'
                   AND jsonb_typeof(aqs.metadata->'optionIds') = 'array'
                   AND jsonb_typeof(aqs.options) = 'array'
                   AND jsonb_array_length(aqs.metadata->'optionIds') = jsonb_array_length(aqs.options)
                  THEN jsonb_array_length(aqs.options)
                  ELSE NULL
                END AS grading_option_count,
                CASE
                  WHEN aqs.metadata->>'snapshotFormat' = '2'
                   AND jsonb_typeof(aqs.metadata->'optionIds') = 'array'
                   AND jsonb_typeof(aqs.options) = 'array'
                   AND jsonb_array_length(aqs.metadata->'optionIds') = jsonb_array_length(aqs.options)
                  THEN NULL
                  ELSE aqs.options
                END AS options,
                aqs.correct_answer,
                aqs.marks,
                aqs.negative_marks,
                aqs.difficulty,
                aqs.question_type,
                aqs.section,
                aqs.section_id,
                (aqs.metadata - ARRAY[
                  'questionTextHi', 'question_text_hi',
                  'optionsHi', 'options_hi',
                  'explanationHi', 'explanation_hi',
                  'passage', 'passageContentHi',
                  'directions', 'directionsHi', 'directions_hi',
                  'passageTitle'
                ]) AS metadata,
                q.public_id,
                q.public_id_uuid
         FROM attempt_question_snapshots aqs
         ${artifactHash ? "JOIN attempts a ON a.id=aqs.attempt_id JOIN assessment_revision_artifacts ar ON ar.artifact_hash=a.artifact_hash AND ar.revision_id=a.test_revision_id" : ""}
         LEFT JOIN questions q ON q.id = aqs.question_id
         WHERE aqs.attempt_id = $1 ${artifactHash ? "AND a.artifact_hash=$2 AND a.user_id=$3 AND a.test_id=$4 AND a.is_deleted IS NOT TRUE" : ""}
         ORDER BY aqs.order_index ASC, aqs.question_number ASC, aqs.id ASC`
      : deliveryOnly
        ? `SELECT aqs.id, aqs.attempt_id, aqs.question_id, aqs.question_version_id,
                  aqs.question_number, aqs.order_index, ${ordinalProjection}, aqs.text, aqs.options,
                  aqs.marks, aqs.negative_marks, aqs.difficulty, aqs.question_type,
                  aqs.section, aqs.section_id, aqs.created_at,
                  (COALESCE(aqs.metadata, '{}'::jsonb) - ARRAY[
                    'answerKey','answerOptionIds','answerKeyRevisionId',
                    'explanationHi','explanation_hi','solutionImageUrl','reviewSpeedGuidance'
                  ]) AS metadata,
                  q.public_id, q.public_id_uuid,
                  CASE WHEN aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb THEN q.question_text_hi END AS question_text_hi,
                  CASE WHEN aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb THEN q.options_hi END AS options_hi,
                  p.content AS live_passage_content, p.content_hi AS live_passage_content_hi,
                  p.title AS live_passage_title
           FROM attempt_question_snapshots aqs
           LEFT JOIN questions q ON q.id = aqs.question_id
           LEFT JOIN passages p ON p.id = q.passage_id AND COALESCE(p.is_active, true)
             AND aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb
           WHERE aqs.attempt_id = $1
           ORDER BY aqs.order_index ASC, aqs.question_number ASC, aqs.id ASC`
        : `SELECT aqs.*,
                q.public_id,
                q.public_id_uuid,
                CASE WHEN aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb THEN q.question_text_hi END AS question_text_hi,
                CASE WHEN aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb THEN q.options_hi END AS options_hi,
                CASE WHEN aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb THEN q.explanation_hi END AS explanation_hi,
                p.content AS live_passage_content,
                p.content_hi AS live_passage_content_hi,
                p.title AS live_passage_title
         FROM attempt_question_snapshots aqs
         LEFT JOIN questions q ON q.id = aqs.question_id
         LEFT JOIN passages p
           ON p.id = q.passage_id AND COALESCE(p.is_active, true)
           AND aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb
         WHERE aqs.attempt_id = $1
         ORDER BY aqs.order_index ASC, aqs.question_number ASC, aqs.id ASC`;
    const { rows } = await db.query(
      querySql,
      gradingOnly && artifactHash
        ? [attemptId, artifactHash, Number(ownerId), Number(testId)]
        : [attemptId],
    );
    const hasArtifactRows = rows.some((row) => row.content_ordinal != null);
    compactDetected ||= hasArtifactRows;
    if (
      !rows.length &&
      !artifactPinKnown &&
      !compactDetected &&
      validArtifactIdentity(ownerId) &&
      validArtifactIdentity(testId)
    ) {
      const pin = await db.query(
        "SELECT to_jsonb(a)->>'artifact_hash' AS artifact_hash FROM attempts a WHERE id=$1 AND user_id=$2 AND test_id=$3 AND is_deleted IS NOT TRUE",
        [attemptId, Number(ownerId), Number(testId)],
      );
      if (!pin.rows[0] || pin.rows[0].artifact_hash != null)
        throw artifactError();
    }
    if (!gradingOnly && hasArtifactRows) return await readArtifact();
    if (gradingOnly && (artifactHash || artifactExpected || hasArtifactRows)) {
      requireIdentity();
      let expected = rows[0]?.artifact_question_count;
      if (!artifactHash) {
        const result = await db.query(
          `SELECT ar.question_count FROM attempts a JOIN assessment_revision_artifacts ar ON ar.artifact_hash=a.artifact_hash AND ar.revision_id=a.test_revision_id WHERE a.id=$1 AND a.user_id=$2 AND a.test_id=$3 AND a.is_deleted IS NOT TRUE`,
          [attemptId, Number(ownerId), Number(testId)],
        );
        expected = result.rows[0]?.question_count;
      }
      const ords = new Set(rows.map((r) => r.content_ordinal));
      if (
        !Number.isInteger(Number(expected)) ||
        Number(expected) <= 0 ||
        rows.length !== Number(expected) ||
        ords.size !== rows.length ||
        [...ords].some(
          (n) => !Number.isInteger(n) || n < 0 || n >= Number(expected),
        )
      )
        throw artifactError();
    }
    const parseMeta = (raw) => {
      if (typeof raw !== "string") return raw || {};
      try {
        return JSON.parse(raw) || {};
      } catch {
        return {};
      }
    };
    // For modern standalone MCQs (and grading-only submit checks) skip the
    // extra passage snapshot read; legacy snapshots still use the existing
    // fallback because their provenance can be incomplete.
    const needsPassageSnapshots =
      !gradingOnly &&
      (rows || []).some((row) => {
        const meta = parseMeta(row.metadata);
        return (
          meta.snapshotFormat !== 2 ||
          meta.passageKey != null ||
          meta.passageId != null ||
          row.passage_id != null
        );
      });
    const passageSnapshotRows = needsPassageSnapshots
      ? ((
          await db.query(
            `SELECT passage_key, passage_id, passage_version_id, title, content, content_hi
           FROM attempt_passage_snapshots WHERE attempt_id = $1`,
            [attemptId],
          )
        ).rows ?? [])
      : [];
    const passageSnapshots = new Map(
      passageSnapshotRows.map((p) => [p.passage_key, p]),
    );

    // Historical passage compatibility: attempts pinned before passage
    // snapshots existed reconstruct the passage version contemporary with
    // the snapshot instead of silently serving today's edited content.
    const reconstructedPassages = new Map();
    if (!gradingOnly) {
      const earliestByPassage = new Map();
      for (const row of rows || []) {
        const m = parseMeta(row.metadata);
        const pid = m.passageId ?? row.passage_id ?? null;
        if (pid == null) continue;
        if (passageSnapshots.has(`p:${pid}`)) continue;
        const when = row.created_at ? new Date(row.created_at) : null;
        const prev = earliestByPassage.get(Number(pid));
        if (prev === undefined || (when && when < prev)) {
          earliestByPassage.set(Number(pid), when);
        }
      }
      for (const [pid, when] of earliestByPassage) {
        try {
          let versionRow = null;
          if (when) {
            // Only a version that existed at snapshot time may be served.
            // Anything later is a revision, not the original passage.
            const res = await db.query(
              `SELECT id, title, content, metadata FROM passage_versions
               WHERE passage_id = $1 AND created_at <= $2
               ORDER BY created_at DESC LIMIT 1`,
              [pid, when.toISOString()],
            );
            versionRow = res?.rows?.[0] || null;
          } else {
            const res2 = await db.query(
              `SELECT id, title, content, metadata FROM passage_versions
               WHERE passage_id = $1 ORDER BY created_at ASC LIMIT 1`,
              [pid],
            );
            versionRow = res2?.rows?.[0] || null;
          }
          if (versionRow) {
            const vMeta =
              typeof versionRow.metadata === "string"
                ? (() => {
                    try {
                      return JSON.parse(versionRow.metadata);
                    } catch {
                      return {};
                    }
                  })()
                : versionRow.metadata || {};
            reconstructedPassages.set(pid, {
              ...versionRow,
              contentHi: vMeta.contentHi ?? vMeta.content_hi ?? null,
            });
          }
        } catch {
          // Reconstruction failures leave the passage unavailable below
          // rather than substituting current live content.
        }
      }
    }
    if (rows && rows.length > 0) {
      return mapAttemptSnapshotRows(
        rows,
        passageSnapshots,
        reconstructedPassages,
        gradingOnly,
      );
    }
  } catch (err) {
    if (err?.code === "REVISION_UNAVAILABLE") throw err;
    if (compactDetected) throw artifactError();
    throw new Error("The attempt questions could not be loaded", {
      cause: err,
    });
  }
  return [];
};

// Keep start-preload and later DB delivery on exactly the same snapshot mapper.
const mapAttemptSnapshotRows = (
  rows,
  passageSnapshots,
  reconstructedPassages,
  gradingOnly = false,
) => {
  return rows.map((r) => {
    const meta =
      typeof r.metadata === "string"
        ? (() => {
            try {
              return JSON.parse(r.metadata);
            } catch {
              return {};
            }
          })()
        : r.metadata || {};

    // New snapshots explicitly capture empty translations as well.
    const pinned = meta.snapshotFormat === 2;
    const rawTextHi = pinned
      ? meta.questionTextHi
      : (meta.questionTextHi ??
        meta.question_text_hi ??
        r.question_text_hi ??
        null);
    const rawOptionsHi = pinned
      ? meta.optionsHi
      : (meta.optionsHi ?? meta.options_hi ?? r.options_hi ?? null);
    const rawExplanationHi = pinned
      ? meta.explanationHi
      : (meta.explanationHi ?? meta.explanation_hi ?? r.explanation_hi ?? null);

    let parsedOptions = [];
    try {
      parsedOptions =
        typeof r.options === "string"
          ? JSON.parse(r.options)
          : Array.isArray(r.options)
            ? r.options
            : [];
    } catch {
      parsedOptions = [];
    }
    if (
      gradingOnly &&
      parsedOptions.length === 0 &&
      Number.isInteger(Number(r.grading_option_count)) &&
      Number(r.grading_option_count) > 0
    ) {
      parsedOptions = Array(Number(r.grading_option_count)).fill("");
    }

    let parsedOptionsHi = null;
    if (rawOptionsHi) {
      try {
        parsedOptionsHi =
          typeof rawOptionsHi === "string"
            ? JSON.parse(rawOptionsHi)
            : Array.isArray(rawOptionsHi)
              ? rawOptionsHi
              : null;
      } catch {
        parsedOptionsHi = null;
      }
    }

    const answerKey = pinned ? meta.answerKey : r.correct_answer;
    const passageKey =
      meta.passageKey ??
      (meta.passageId != null ? `p:${meta.passageId}` : null);
    const passageSnapshot =
      (passageKey && passageSnapshots.get(passageKey)) || null;
    const reconstructedPassage = passageSnapshot
      ? null
      : reconstructedPassages.get(Number(meta.passageId ?? r.passage_id)) ||
        null;
    return {
      id: r.question_id || meta.sourceQuestionId || r.id,
      publicId: meta.publicQuestionId ?? r.public_id,
      publicIdUuid: meta.publicQuestionIdUuid ?? r.public_id_uuid,
      _id: r.question_id || meta.sourceQuestionId || r.id,
      question_id: r.question_id,
      questionText: r.text,
      question_text: r.text,
      question: r.text,
      questionTextHi: rawTextHi,
      question_text_hi: rawTextHi,
      options: parsedOptions,
      optionsHi: parsedOptionsHi,
      options_hi: parsedOptionsHi,
      correctAnswer: answerKey,
      correct_answer: answerKey,
      correct_option: answerKey,
      optionIds: meta.optionIds,
      correctOptionIds: meta.answerOptionIds,
      correct_option_ids: meta.answerOptionIds,
      passage:
        passageSnapshot?.content ??
        reconstructedPassage?.content ??
        meta.passage ??
        // Never silently substitute today's edited passage for a known
        // passage whose original content cannot be recovered.
        (pinned || meta.passageId != null || passageKey
          ? null
          : (r.live_passage_content ?? null)),
      passageTitle:
        passageSnapshot?.title ??
        reconstructedPassage?.title ??
        meta.passageTitle ??
        (pinned || meta.passageId != null || passageKey
          ? null
          : (r.live_passage_title ?? null)),
      passageProvenance: passageSnapshot
        ? "pinned"
        : reconstructedPassage
          ? "reconstructed"
          : meta.passage
            ? "pinned"
            : meta.passageId != null || passageKey
              ? "unavailable"
              : !pinned && r.live_passage_content
                ? "live"
                : null,
      passageUnavailable: Boolean(
        (meta.passageId != null || passageKey) &&
        !passageSnapshot &&
        !reconstructedPassage &&
        !meta.passage,
      ),
      passageHi:
        passageSnapshot?.content_hi ??
        meta.passageContentHi ??
        reconstructedPassage?.contentHi ??
        null,
      passage_hi:
        passageSnapshot?.content_hi ??
        meta.passageContentHi ??
        reconstructedPassage?.contentHi ??
        null,
      directions: meta.directions ?? null,
      directionsHi: meta.directionsHi ?? null,
      directions_hi: meta.directionsHi ?? null,
      questionFormat: meta.questionFormat ?? null,
      question_format: meta.questionFormat ?? null,
      passageId: meta.passageId ?? r.passage_id ?? null,
      passageVersionId:
        passageSnapshot?.passage_version_id ?? reconstructedPassage?.id ?? null,
      questionVersionId: r.question_version_id,
      questionVersionNumber: meta.questionVersionNumber,
      passageBlanks: meta.passageBlanks,
      clozeMetadata: meta.clozeMetadata,
      sectionLevel: meta.sectionLevel,
      section_level: meta.sectionLevel,
      solutionImageUrl: meta.solutionImageUrl,
      questionRevisionId: meta.questionRevisionId,
      answerKeyRevisionId: meta.answerKeyRevisionId,
      questionNumber: r.question_number,
      imageAssetId: meta.imageAssetId,
      imageUrl: meta.imageUrl,
      explanation: r.explanation,
      explanationHi: rawExplanationHi,
      explanation_hi: rawExplanationHi,
      marks:
        r.marks !== null &&
        r.marks !== undefined &&
        r.marks !== "" &&
        Number.isFinite(Number(r.marks))
          ? Number(r.marks)
          : null,
      negativeMarks:
        r.negative_marks !== null &&
        r.negative_marks !== undefined &&
        r.negative_marks !== "" &&
        Number.isFinite(Number(r.negative_marks))
          ? Number(r.negative_marks)
          : null,
      negative_marks:
        r.negative_marks !== null &&
        r.negative_marks !== undefined &&
        r.negative_marks !== "" &&
        Number.isFinite(Number(r.negative_marks))
          ? Number(r.negative_marks)
          : null,
      difficulty: r.difficulty,
      questionType: r.question_type,
      question_type: r.question_type,
      section: r.section,
      sectionPath: meta.sectionPath ?? r.section ?? null,
      sectionId: r.section_id,
      section_id: r.section_id,
      orderIndex: r.order_index,
      ...getReviewSpeedGuidance({ metadata: meta }),
      metadata: meta,
    };
  });
};

export const areAttemptQuestionsPinned = (questions) =>
  questions.length > 0 &&
  questions.every((question) => question.metadata?.snapshotFormat === 2);

export const fetchPinnedAttemptQuestions = async (attempt, db, options) => {
  let meta = attempt?.metadata ?? {};
  if (typeof meta === "string") {
    try {
      meta = JSON.parse(meta);
    } catch {
      meta = {};
    }
  }
  const questions = await fetchAttemptSnapshotQuestions(
    getInternalId(attempt),
    db,
    {
      ...options,
      artifactHash: attempt?.artifactHash ?? attempt?.artifact_hash ?? null,
      artifactExpected: meta?.artifactSnapshot === true,
      artifactPinKnown:
        Object.hasOwn(attempt ?? {}, "artifactHash") ||
        Object.hasOwn(attempt ?? {}, "artifact_hash"),
      ownerId: attempt?.userId ?? attempt?.user_id,
      testId: attempt?.testId ?? attempt?.test_id,
    },
  );
  const expectedCount = Number(meta?.questionSnapshotCount);
  if (
    expectedCount > 0 &&
    (questions.length !== expectedCount ||
      !areAttemptQuestionsPinned(questions))
  ) {
    throw artifactError();
  }
  return questions;
};

const hashSnapshotValue = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const getQuestionRevisionIds = (question) => {
  const identity = getQuestionSourceIdentity(question);
  const optionIds = getQuestionOptionIds(question);
  const en = getQuestionOptions(question);
  const hi = question.optionsHi ?? question.options_hi;
  const options = optionIds.map((id, index) => [id, en[index], hi?.[index]]);
  options.sort(([left], [right]) => left.localeCompare(right));

  const answer = getCorrectOption(question);
  const normalized = normalizeScorerOption(answer);
  const positions = Array.isArray(normalized) ? normalized : [normalized];
  const type = getQuestionType(question);
  const isChoice = getQuestionResponseType(question) === "choice";
  const key =
    isChoice &&
    positions.every((index) => Number.isInteger(index) && optionIds[index])
      ? positions.map((index) => optionIds[index]).sort()
      : answer;
  return {
    questionRevisionId: hashSnapshotValue([
      identity,
      getQuestionText(question),
      question.questionTextHi ?? question.question_text_hi,
      options,
      type,
      question.imageAssetId ?? question.image_asset_id,
      question.imageUrl ?? question.image_url ?? question.image,
      question.explanation,
      question.explanationHi ?? question.explanation_hi,
    ]),
    answerKeyRevisionId: hashSnapshotValue([identity, key]),
  };
};

const orderedIndices = (count, seed) =>
  Array.from({ length: count }, (_, index) => ({
    index,
    key: createHash("sha256")
      .update(JSON.stringify([seed, index]))
      .digest("hex"),
  }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(({ index }) => index);

export const prepareAttemptQuestions = (questions, test, attemptId) => {
  const revisions = questions.map((question) => ({
    ...question,
    ...getQuestionRevisionIds(question),
  }));
  let ordered = revisions;
  if (test.shuffleQuestions ?? test.shuffle_questions) {
    // Passage-linked questions must stay together and in source order.
    // Groups are shuffled; the members of a group are not.
    const groups = new Map();
    for (const question of revisions) {
      const section =
        question.sectionId ?? question.section_id ?? question.section ?? null;
      const passage =
        question.passageId ??
        question.passage_id ??
        question.passage ??
        question.comprehensionId ??
        question.comprehension_id ??
        question.comprehension ??
        null;
      const key =
        passage != null
          ? `${section}::passage:${String(passage).slice(0, 60)}`
          : `${section}::question:${getQuestionId(question)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(question);
    }
    const keys = [...groups.keys()];
    ordered = orderedIndices(keys.length, [attemptId, "questions"]).flatMap(
      (index) => groups.get(keys[index]),
    );
  }

  if (!(test.shuffleOptions ?? test.shuffle_options)) return ordered;
  return ordered.map((question) => {
    if (getQuestionResponseType(question) !== "choice") return question;
    const en = getQuestionOptions(question);
    const hi = question.optionsHi ?? question.options_hi;
    const optionCount = en.length || hi?.length || 0;
    const normalized = normalizeScorerOption(getCorrectOption(question));
    const answerPositions = Array.isArray(normalized)
      ? normalized
      : [normalized];
    if (
      optionCount < 2 ||
      (hi?.length && hi.length !== optionCount) ||
      answerPositions.some(
        (index) =>
          !Number.isInteger(index) || index < 0 || index >= optionCount,
      )
    )
      return question;

    const order = orderedIndices(optionCount, [
      attemptId,
      "options",
      getQuestionId(question),
    ]);
    const answerKey = answerPositions.map((index) => order.indexOf(index));
    const correctOption = Array.isArray(normalized) ? answerKey : answerKey[0];
    const optionsHi = hi?.length ? order.map((index) => hi[index]) : hi;
    const optionIds = getQuestionOptionIds(question);
    const correctOptionIds = getQuestionCorrectOptionIds(question);
    const source = question.sourceConfig ?? question.source_config;
    return {
      ...question,
      options: en.length ? order.map((index) => en[index]) : en,
      optionsHi,
      options_hi: optionsHi,
      correctOption,
      ...(getStoredResponseKey(question) !== undefined
        ? { sourceConfig: { ...source, correctAnswerValue: correctOption } }
        : {}),
      optionIds: order.map((index) => optionIds[index]),
      correctOptionIds,
      correct_option_ids: correctOptionIds,
    };
  });
};

const passageKeyFor = (question) => {
  const passageId = question.passageId ?? question.passage_id ?? null;
  if (passageId != null) return `p:${passageId}`;
  const content =
    question.passage ?? question.passageText ?? question.comprehension ?? null;
  return content
    ? `t:${createHash("sha256").update(String(content)).digest("hex").slice(0, 16)}`
    : null;
};

const buildSnapshotPassages = (questions) => {
  const passageRows = [];
  const seenPassages = new Set();
  for (const q of questions) {
    const passageKey = passageKeyFor(q);
    if (!passageKey || seenPassages.has(passageKey)) continue;
    const content = q.passage ?? q.passageText ?? q.comprehension ?? null;
    if (!content) continue;
    seenPassages.add(passageKey);
    passageRows.push({
      passage_id: q.passageId ?? q.passage_id ?? null,
      passage_version_id: q.passageVersionId ?? q.passage_version_id ?? null,
      passage_key: passageKey,
      title: q.passageTitle ?? q.passage_title ?? null,
      content,
      content_hi: q.passageHi ?? q.passage_hi ?? q.passageContentHi ?? null,
      metadata: { source: "attempt" },
    });
  }
  return { passageRows, seenPassages };
};
const frozenQuestionContent = (q) => ({
  text: getQuestionText(q) || q.question || "",
  explanation: q.explanation || "",
  metadata: {
    passageTitle: q.passageTitle ?? q.passage_title ?? null,
    passageContentHi: q.passageHi ?? q.passage_hi ?? q.passageContentHi ?? null,
    directions: q.directions ?? null,
    directionsHi: q.directionsHi ?? q.directions_hi ?? null,
    questionTextHi: q.questionTextHi ?? q.question_text_hi ?? null,
    explanationHi: q.explanationHi ?? q.explanation_hi ?? null,
  },
});
// Stage first on unambiguous text-only single-choice placements. Media,
// multiple-answer and duplicate-bank placements remain on the legacy writer.
const artifactEligibleQuestions = (questions, seenPassages) => {
  const ids = new Set();
  return (
    questions.length > 0 &&
    questions.every((q) => {
      const id = Number(getQuestionId(q));
      const alias = q.publicId ?? q.public_id;
      const uuid = q.publicIdUuid ?? q.public_id_uuid;
      const media =
        q.imageAssetId ||
        q.image_asset_id ||
        q.imageUrl ||
        q.image_url ||
        q.image ||
        q.solutionImageUrl ||
        q.solution_image_url ||
        (q.sourceConfig ?? q.source_config)?.portableMedia;
      const visibleAndReview = JSON.stringify([
        frozenQuestionContent(q),
        q.passage,
        q.passageText,
        q.comprehension,
        getQuestionOptions(q),
        q.optionsHi ?? q.options_hi,
      ]);
      if (
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        ids.has(id) ||
        !["single_correct", "single-correct", "mcq"].includes(
          getQuestionType(q),
        ) ||
        getQuestionResponseType(q) !== "choice" ||
        media ||
        /<img\b|https?:\/\/|data:image|!\[/i.test(visibleAndReview) ||
        typeof alias !== "string" ||
        !alias.trim() ||
        typeof uuid !== "string" ||
        !uuid.trim() ||
        (passageKeyFor(q) != null && !seenPassages.has(passageKeyFor(q)))
      )
        return false;
      ids.add(id);
      return true;
    })
  );
};
export async function prepareFrozenRevisionArtifact(client, revision) {
  if (
    !artifactWriteEnabled() ||
    !revision?.snapshot ||
    (revision.snapshot.test?.content_source ??
      revision.snapshot.test?.contentSource) === "json-file"
  )
    return null;
  const questions = extractQuestionsFromRevisionSnapshot(revision);
  const { passageRows, seenPassages } = buildSnapshotPassages(questions);
  if (!artifactEligibleQuestions(questions, seenPassages)) return null;
  return registerRevisionArtifact(
    client,
    revision.id,
    questions.map(frozenQuestionContent),
    passageRows,
  );
}

export const saveAttemptQuestionSnapshots = async (
  client,
  attemptId,
  questions,
  {
    jsonContent = false,
    newlyInsertedAttempt = false,
    returnDeliveryQuestions = false,
    preparedArtifact = null,
    ownerId,
    testId,
    revisionId = null,
    onArtifactPinned,
  } = {},
) => {
  if (!attemptId || !Array.isArray(questions) || questions.length === 0) return;
  // Only the caller that successfully inserted the attempt in this same
  // transaction can skip the existence lookup. Resume/recovery keeps it.
  if (!newlyInsertedAttempt) {
    const existing = await client.query(
      `SELECT 1 FROM attempt_question_snapshots WHERE attempt_id = $1 LIMIT 1`,
      [attemptId],
    );
    if (existing.rows?.length) return;
  }

  const imageIds = [
    ...new Set(
      questions
        .map((question) =>
          Number(question.imageAssetId ?? question.image_asset_id),
        )
        .filter((id) => Number.isInteger(id) && id > 0 && id <= 2147483647),
    ),
  ];
  const imageVersions = new Map();
  if (imageIds.length) {
    const { rows } = await client.query(
      `SELECT id, url, jsonb_build_object('provider', metadata->>'provider', 'storageKey', metadata->>'storageKey',
         'assetId', metadata->>'assetId', 'versionId', metadata->>'versionId', 'sha256', metadata->>'sha256') AS metadata
       FROM assets WHERE id = ANY($1::int[]) AND is_active = true
         AND metadata ? 'versionId'`,
      [imageIds],
    );
    for (const asset of rows) imageVersions.set(Number(asset.id), asset);
  }

  // Keep one statement as well as one transaction, even for multi-question papers.
  const snapshotRows = questions.map((q, index) => {
    const id = getQuestionId(q);
    const numberId = Number(id);
    const questionId =
      !jsonContent && Number.isSafeInteger(numberId) && numberId > 0
        ? numberId
        : null;
    const answerKey = getCorrectOption(q);
    const revisions =
      q.questionRevisionId && q.answerKeyRevisionId
        ? {
            questionRevisionId: q.questionRevisionId,
            answerKeyRevisionId: q.answerKeyRevisionId,
          }
        : getQuestionRevisionIds(q);
    const rawMarks =
      q.junctionMarks ??
      q.junction_marks ??
      q.marks ??
      q.positiveMarks ??
      q.positive_marks;
    const snapshotMarks =
      rawMarks !== undefined &&
      rawMarks !== null &&
      rawMarks !== "" &&
      typeof rawMarks !== "boolean" &&
      Number.isFinite(Number(rawMarks))
        ? Number(rawMarks)
        : null;
    const rawNegMarks =
      q.negativeMarks ??
      q.negative_marks ??
      q.junctionNegMarks ??
      q.junction_neg_marks;
    const snapshotNegMarks =
      rawNegMarks !== undefined &&
      rawNegMarks !== null &&
      rawNegMarks !== "" &&
      typeof rawNegMarks !== "boolean" &&
      Number.isFinite(Number(rawNegMarks))
        ? Math.max(0, Number(rawNegMarks))
        : q.negativeMarking === false || q.negative_marking === false
          ? 0
          : null;
    const legacyAnswer = normalizeScorerOption(answerKey);
    const content = frozenQuestionContent(q);
    return {
      question_id: questionId,
      question_version_id: q.questionVersionId ?? q.question_version_id ?? null,
      question_number: q.questionNumber ?? q.question_number ?? index + 1,
      text: content.text,
      options: getQuestionOptions(q),
      correct_answer:
        Number.isInteger(legacyAnswer) &&
        legacyAnswer >= -2147483648 &&
        legacyAnswer <= 2147483647
          ? legacyAnswer
          : 0,
      explanation: content.explanation,
      marks: snapshotMarks,
      negative_marks: snapshotNegMarks,
      difficulty: q.difficulty || "medium",
      question_type: getQuestionType(q),
      section: q.section || q.subject || q.section_name || null,
      section_id: Number(q.sectionId ?? q.section_id) || null,
      order_index: index,
      ...(preparedArtifact
        ? { content_ordinal: q.sourcePlacementOrdinal }
        : {}),
      metadata: {
        ...content.metadata,
        snapshotFormat: 2,
        ...revisions,
        reviewSpeedGuidance: getReviewSpeedGuidance(q),
        sourceQuestionId: id,
        publicQuestionId: q.publicId ?? q.public_id ?? null,
        publicQuestionIdUuid: q.publicIdUuid ?? q.public_id_uuid ?? null,
        provenance: {
          sourceIdentity: getQuestionSourceIdentity(q),
          officialRevision:
            (q.sourceConfig ?? q.source_config)?.officialRevision ?? null,
          taxonomy: Object.fromEntries(
            ["subject", "chapter", "topic", "subtopic"].map((level) => [
              level,
              q[`${level}Id`] ?? q[`${level}_id`] ?? null,
            ]),
          ),
          imageAssetId: q.imageAssetId ?? q.image_asset_id ?? null,
          portableMedia:
            (q.sourceConfig ?? q.source_config)?.portableMedia ?? null,
        },
        answerKey,
        optionIds: getQuestionOptionIds(q),
        answerOptionIds: getQuestionCorrectOptionIds(q),
        passageId: q.passageId ?? q.passage_id ?? null,
        passageKey: passageKeyFor(q),
        questionFormat: q.questionFormat ?? q.question_format ?? null,
        questionVersionNumber:
          q.questionVersionNumber ??
          q.question_version_number ??
          q.version ??
          null,
        passageBlanks: q.passageBlanks ?? q.passage_blanks ?? null,
        clozeMetadata:
          q.clozeMetadata ??
          q.cloze_metadata ??
          (q.sourceConfig ?? q.source_config)?.cloze ??
          null,
        solutionImageUrl: q.solutionImageUrl ?? q.solution_image_url ?? null,
        sectionPath: q.sectionPath ?? q.section_path ?? null,
        sectionLevel: q.sectionLevel ?? q.section_level ?? null,
        moduleName:
          q.moduleName ??
          q.module_name ??
          (q.sourceConfig ?? q.source_config)?.moduleName ??
          (q.sourceConfig ?? q.source_config)?.module_name ??
          null,
        moduleNumber:
          q.moduleNumber ??
          q.module_number ??
          (q.sourceConfig ?? q.source_config)?.moduleNumber ??
          (q.sourceConfig ?? q.source_config)?.module_number ??
          null,
        optionsHi: q.optionsHi ?? q.options_hi ?? null,
        imageAssetId: q.imageAssetId ?? q.image_asset_id ?? null,
        versionedImageAsset:
          imageVersions.get(Number(q.imageAssetId ?? q.image_asset_id)) ?? null,
        imageUrl: q.imageUrl ?? q.image_url ?? q.image ?? null,
      },
    };
  });

  const { passageRows, seenPassages } = buildSnapshotPassages(questions);
  // Persist questions, unique passages and the pin marker in one database round trip.
  const manifest =
    newlyInsertedAttempt &&
    !jsonContent &&
    preparedArtifact &&
    validArtifactIdentity(ownerId) &&
    validArtifactIdentity(testId) &&
    artifactEligibleQuestions(questions, seenPassages)
      ? artifactManifest(
          preparedArtifact,
          revisionId,
          snapshotRows,
          passageRows,
        )
      : null;
  const persisted = manifest
    ? await client.query(
        `SELECT * FROM public.persist_revision_manifest($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
        [
          attemptId,
          Number(ownerId),
          Number(testId),
          manifest.hash,
          JSON.stringify(manifest.questions),
          JSON.stringify(manifest.passages),
        ],
      )
    : await client.query(
        `WITH inserted AS (
       INSERT INTO attempt_question_snapshots (
         attempt_id, question_id, question_version_id, question_number, text, options,
         correct_answer, explanation, marks, negative_marks, difficulty, question_type,
         section, section_id, order_index, metadata
       )
       SELECT $1, question_id, question_version_id, question_number, text, options,
              correct_answer, explanation, marks, negative_marks, difficulty,
              question_type, section, section_id, order_index, metadata
       FROM jsonb_to_recordset($2::jsonb) AS snapshot(
         question_id int, question_version_id int, question_number int, text text, options jsonb,
         correct_answer int, explanation text, marks numeric, negative_marks numeric,
         difficulty text, question_type text, section text, section_id int, order_index int,
         metadata jsonb
       )
       RETURNING id
     )
     , inserted_passages AS (
       INSERT INTO attempt_passage_snapshots
         (attempt_id, passage_id, passage_version_id, passage_key, title, content, content_hi, metadata)
       SELECT $1, p.passage_id, p.passage_version_id, p.passage_key, p.title, p.content, p.content_hi, p.metadata
       FROM jsonb_to_recordset($3::jsonb) AS p(
         passage_id int, passage_version_id uuid, passage_key text,
         title text, content text, content_hi text, metadata jsonb
       )
       ON CONFLICT (attempt_id, passage_key) DO NOTHING
       RETURNING id
     )
     UPDATE attempts
     SET metadata = COALESCE(metadata, '{}'::jsonb) ||
       jsonb_build_object('questionSnapshotCount', (SELECT COUNT(*) FROM inserted))
     WHERE id = $1
     RETURNING id, (SELECT COUNT(*) FROM inserted_passages) AS passage_count`,
        [attemptId, JSON.stringify(snapshotRows), JSON.stringify(passageRows)],
      );
  if (!persisted.rows?.length) {
    throw new Error("The attempt snapshot marker could not be saved");
  }
  if (manifest) {
    if (
      Number(persisted.rows[0].question_count) !== snapshotRows.length ||
      Number(persisted.rows[0].passage_count) !== passageRows.length
    )
      throw artifactError();
    onArtifactPinned?.(manifest.hash);
  }

  // Fresh snapshots can be delivered from the exact rows just persisted
  // (after commit) if their identities, passages and assets are complete.
  // For bank content, a legacy revision that did not freeze public aliases
  // must still use the existing DB join. Never invent an alias or omit it.
  if (
    returnDeliveryQuestions &&
    newlyInsertedAttempt &&
    snapshotRows.every(
      (row) =>
        (jsonContent ||
          (Number.isSafeInteger(row.question_id) &&
            row.question_id > 0 &&
            typeof row.metadata.publicQuestionId === "string" &&
            Boolean(row.metadata.publicQuestionId.trim()) &&
            typeof row.metadata.publicQuestionIdUuid === "string" &&
            Boolean(row.metadata.publicQuestionIdUuid.trim()))) &&
        Boolean(row.metadata.sourceQuestionId) &&
        Number.isInteger(row.question_number) &&
        (row.question_version_id == null ||
          Number.isInteger(row.question_version_id)) &&
        [row.marks, row.negative_marks].every(
          (n) => n == null || Math.abs(n * 100 - Math.round(n * 100)) < 1e-8,
        ) &&
        (row.metadata.passageKey == null ||
          seenPassages.has(row.metadata.passageKey)),
    )
  ) {
    return mapAttemptSnapshotRows(
      snapshotRows.map(
        ({
          correct_answer: _answer,
          explanation: _explanation,
          metadata,
          ...row
        }) => {
          const {
            answerKey: _key,
            answerOptionIds: _answerIds,
            answerKeyRevisionId: _answerRevision,
            explanationHi: _explanationHi,
            solutionImageUrl: _solution,
            reviewSpeedGuidance: _guidance,
            ...deliveryMeta
          } = metadata;
          return { ...row, metadata: deliveryMeta };
        },
      ),
      new Map(passageRows.map((row) => [row.passage_key, row])),
      new Map(),
    );
  }
  return null;
};

export const findAttemptByIdentifier = (attemptId) =>
  findEntityByIdentifier(dbHelpers, "attempts", attemptId);

export const findSeriesByIdentifier = (seriesId) =>
  findEntityByIdentifier(dbHelpers, "testSeries", seriesId, {
    slugFields: ["slug"],
  });

export const findQuestionByIdentifier = (questionId) =>
  findEntityByIdentifier(dbHelpers, "questions", questionId);

export const getTestSeriesId = (source = {}) =>
  source.testSeriesId ??
  source.test_series_id ??
  source.seriesId ??
  source.series_id ??
  null;

export const normalizeSubmittedAnswers = async (answers, questions = null) => {
  if (!Array.isArray(answers)) {
    return [];
  }

  const cache = new Map();
  if (questions) {
    for (const question of questions) {
      const id = getQuestionId(question);
      for (const alias of [
        id,
        question.publicId ?? question.public_id,
        question.publicIdUuid ?? question.public_id_uuid,
      ]) {
        if (alias != null && id != null) cache.set(String(alias), id);
      }
    }
  }

  return Promise.all(
    answers.map(async (entry) => {
      if (!entry || typeof entry !== "object") {
        return entry;
      }

      const rawQuestionId = entry.questionId;
      if (rawQuestionId === undefined || rawQuestionId === null) {
        return entry;
      }

      // Autosave sends internal integer IDs. A lookup would return the same
      // ID on a hit and keep it on a miss. String aliases still need resolving.
      if (!questions && Number.isSafeInteger(rawQuestionId)) {
        return { ...entry };
      }
      // The question mapper serializes canonical numeric IDs as strings.
      // They denote the same integer PK and need no database round trip.
      if (
        !questions &&
        typeof rawQuestionId === "string" &&
        /^[1-9][0-9]*$/.test(rawQuestionId) &&
        Number.isSafeInteger(Number(rawQuestionId))
      ) {
        return { ...entry, questionId: Number(rawQuestionId) };
      }

      const cacheKey = String(rawQuestionId);
      if (questions) {
        return { ...entry, questionId: cache.get(cacheKey) ?? rawQuestionId };
      }
      if (!cache.has(cacheKey)) {
        cache.set(cacheKey, findQuestionByIdentifier(rawQuestionId));
      }

      const question = await cache.get(cacheKey);
      return {
        ...entry,
        questionId: getInternalId(question) ?? rawQuestionId,
      };
    }),
  );
};

export const publishEvent = async (eventName, payload) => {
  try {
    await emitDomainEvent(eventName, payload);
  } catch (error) {
    logger.error(`[EventBus] Failed to publish "${eventName}":`, error.message);
  }
};

export const parseAssetId = (value) => {
  const cleanValue = nullIfEmpty(value);
  if (cleanValue === null) return null;
  const numeric = Number.parseInt(cleanValue, 10);
  return Number.isNaN(numeric) ? null : numeric;
};

export const buildAssetMap = async (assetIds) => {
  const uniqueIds = Array.from(
    new Set(assetIds.map(parseAssetId).filter(Boolean)),
  );
  if (uniqueIds.length === 0) return new Map();

  const assets = await dbHelpers.find("assets", {
    id: { $in: uniqueIds },
    isActive: true,
  });

  const map = new Map();
  assets.forEach((asset) => {
    const id = parseAssetId(asset.id || asset._id);
    if (id) {
      map.set(id, resolveAssetAccessUrl(asset) || asset.url || null);
    }
  });

  return map;
};

export const enrichTestsWithBannerAssets = async (tests) => {
  if (!Array.isArray(tests) || tests.length === 0) return tests;

  const bannerIds = tests
    .map((test) => test.bannerAssetId || test.banner_asset_id)
    .map(parseAssetId)
    .filter(Boolean);

  const assetMap = await buildAssetMap(bannerIds);

  return tests.map((test) => {
    const bannerAssetId = parseAssetId(
      test.bannerAssetId || test.banner_asset_id,
    );
    const bannerUrl = bannerAssetId
      ? assetMap.get(bannerAssetId) || null
      : test.bannerUrl ||
        test.banner_url ||
        test.bannerImageUrl ||
        test.banner_image_url ||
        null;

    return {
      ...test,
      testSeriesId: getTestSeriesId(test),
      bannerAssetId,
      bannerUrl,
    };
  });
};

export const enrichQuestionsWithImageAssets = async (questions) => {
  if (!Array.isArray(questions) || questions.length === 0) return questions;

  const imageIds = questions
    .map((question) => question.imageAssetId || question.image_asset_id)
    .map(parseAssetId)
    .filter(Boolean);

  const assetMap = await buildAssetMap(imageIds);

  return questions.map((question) => {
    const imageAssetId = parseAssetId(
      question.imageAssetId || question.image_asset_id,
    );
    const imageUrl = imageAssetId
      ? assetMap.get(imageAssetId) ||
        question.imageUrl ||
        question.image_url ||
        null
      : question.imageUrl ||
        question.image_url ||
        question.questionImageUrl ||
        question.question_image_url ||
        question.image ||
        null;

    return {
      ...question,
      imageAssetId,
      imageUrl,
    };
  });
};

export async function refreshPinnedQuestionImages(questions) {
  const unique = new Map();
  for (const question of questions) {
    const asset = question.metadata?.versionedImageAsset;
    if (asset?.id) unique.set(asset.id, asset);
  }
  if (!unique.size) return enrichQuestionsWithImageAssets(questions);

  const signed = new Map();
  const assets = [...unique.values()];
  // Keep bounded parallelism when many figures need object-store signatures.
  for (let offset = 0; offset < assets.length; offset += 8) {
    const batch = assets.slice(offset, offset + 8);
    const resolved = await Promise.allSettled(
      batch.map((asset) => assetStorage.resolveFreshAssetAccessUrl(asset)),
    );
    resolved.forEach((entry, index) => {
      signed.set(
        batch[index].id,
        entry.status === "fulfilled" ? entry.value : null,
      );
    });
  }
  const fallback = await enrichQuestionsWithImageAssets(questions);
  return fallback.map((question) => {
    const asset = question.metadata?.versionedImageAsset;
    return asset?.id
      ? { ...question, imageUrl: signed.get(asset.id) ?? null }
      : question;
  });
}

export const sanitizeQuestionForAttempt = (question) => {
  const {
    correctAnswer,
    correctOption,
    correct_option,
    correct_answer,
    correctOptionId,
    correct_option_id,
    correctOptionIds,
    correct_option_ids,
    correct,
    answer,
    isCorrect,
    is_correct,
    explanation,
    explanationHi,
    explanation_hi,
    solution,
    solution_image_url,
    solutionImageUrl,
    solution_image,
    solutionImage,
    solution_image_url_hi,
    solutionImageUrlHi,
    metadata,
    sourceConfig,
    source_config,
    answerKeyRevisionId,
    speedTip,
    speed_tip,
    predictedWeight,
    predicted_weight,
    method,
    trap,
    targetSeconds,
    target_seconds,
    sourcePlacementOrdinal,
    ...safeQuestion
  } = question;

  return {
    ...safeQuestion,
    questionType: getQuestionType(question),
    optionIds: getQuestionOptionIds(question),
    options: sanitizeOptions(safeQuestion.options),
    optionsHi: sanitizeOptions(safeQuestion.optionsHi),
    options_hi: sanitizeOptions(safeQuestion.options_hi),
  };
};

export const normalizeOptionIndex = (value) => {
  const cleanValue = nullIfEmpty(value);
  if (cleanValue === null) return null;
  if (typeof cleanValue === "number" && Number.isFinite(cleanValue)) {
    return cleanValue === -1 ? null : cleanValue;
  }
  const str = String(cleanValue).trim();
  if (str === "" || str === "-1") return null;
  if (/^[A-Za-z]$/.test(str)) {
    return str.toUpperCase().charCodeAt(0) - 65;
  }
  if (/^-?[0-9]+$/.test(str)) {
    const num = Number(str);
    return num === -1 ? null : num;
  }
  return cleanValue;
};

export const getQuestionId = (question) => question?._id || question?.id;

export const getQuestionText = (question) => {
  return (
    question?.questionText ?? question?.question_text ?? question?.text ?? ""
  );
};

export const getCorrectOption = (question) => {
  return (
    getStoredResponseKey(question) ??
    question?.correctOption ??
    question?.correct_option ??
    question?.correct_option_id ??
    question?.correctOptionId ??
    question?.correctAnswer ??
    question?.correct_answer ??
    question?.correct ??
    question?.answer ??
    null
  );
};

export const getUserAnswerForQuestion = (attempt, question, index) => {
  const answers = Array.isArray(attempt?.answers) ? attempt.answers : [];
  const questionId = getQuestionId(question);

  if (questionId !== null && questionId !== undefined) {
    const foundById = answers.find((answer) =>
      idsMatch(answer?.questionId, questionId),
    );
    if (foundById) {
      return foundById.selectedOption ?? null;
    }
  }

  const foundByIndex = answers.find(
    (answer) =>
      (answer?.questionId === undefined || answer?.questionId === null) &&
      answer?.questionIndex !== undefined &&
      Number(answer.questionIndex) === index,
  );

  return foundByIndex?.selectedOption ?? null;
};

/**
 * Aggregates crowd/community statistics across recent completed attempts for a test.
 * Bounded to the latest 120 completed attempts + cached for 60s so result endpoints
 * stay fast without dragging multi-megabyte JSONB answer blobs across the WAN.
 */
const COMMUNITY_STATS_TTL_MS = 60_000;
const COHORT_RANK_TTL_MS = 15_000;
const MAX_RESULT_CACHE_ENTRIES = 200;
const communityStatsCache = new Map();
const cohortRankCache = new Map();

const shouldBypassResultCache = () =>
  process.env.NODE_ENV === "test" || Boolean(process.env.JEST_WORKER_ID);

export const clearTestHelperResultCaches = () => {
  communityStatsCache.clear();
  cohortRankCache.clear();
};

const getBoundedCache = (cache, key) => {
  if (shouldBypassResultCache()) return null;
  const entry = cache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    return entry.value;
  }
  if (entry) cache.delete(key);
  return null;
};

const setBoundedCache = (cache, key, value, ttlMs) => {
  if (shouldBypassResultCache()) return;
  if (cache.size >= MAX_RESULT_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
};

export const fetchTestCommunityQuestionStats = async (testId) => {
  if (!testId) return {};
  const cacheKey = String(testId);
  const cached = getBoundedCache(communityStatsCache, cacheKey);
  if (cached !== null) {
    return cached;
  }

  try {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const { rows } = await pool.query(
      `SELECT answers FROM attempts 
       WHERE test_id = $1
         AND (is_completed = true OR status IN ('completed', 'submitted', 'Completed', 'Submitted'))
         AND answers IS NOT NULL
       ORDER BY COALESCE(submitted_at, created_at) DESC NULLS LAST, id DESC
       LIMIT 120`,
      [testId],
    );

    if (!rows || rows.length === 0) {
      setBoundedCache(
        communityStatsCache,
        cacheKey,
        {},
        COMMUNITY_STATS_TTL_MS,
      );
      return {};
    }

    const statsMap = {};
    for (const row of rows) {
      const answers = Array.isArray(row.answers) ? row.answers : [];
      for (const ans of answers) {
        const qId =
          ans.questionId ??
          ans.question_id ??
          (ans.questionIndex !== undefined ? `idx_${ans.questionIndex}` : null);
        if (qId === null || qId === undefined) continue;
        const key = String(qId);
        if (!statsMap[key]) {
          statsMap[key] = {
            attempts: 0,
            correct: 0,
            totalTime: 0,
            timeCount: 0,
          };
        }
        const hasAttempted =
          ans.isUnattempted === false ||
          (ans.isUnattempted === undefined &&
            ans.selectedOption !== null &&
            ans.selectedOption !== undefined &&
            ans.selectedOption !== -1 &&
            ans.selectedOption !== "");
        if (hasAttempted) {
          statsMap[key].attempts++;
          if (ans.isCorrect === true || ans.is_correct === true) {
            statsMap[key].correct++;
          }
          const t = Number(ans.timeSpent ?? ans.time_spent);
          if (Number.isFinite(t) && t > 0) {
            statsMap[key].totalTime += t;
            statsMap[key].timeCount++;
          }
        }
      }
    }

    const compiled = {};
    for (const [key, s] of Object.entries(statsMap)) {
      compiled[key] = {
        attempts: s.attempts,
        correct: s.correct,
        correctPercentage:
          s.attempts > 0 ? Math.round((s.correct / s.attempts) * 100) : 0,
        averageTimeSeconds:
          s.timeCount > 0 ? Math.round(s.totalTime / s.timeCount) : null,
      };
    }
    setBoundedCache(
      communityStatsCache,
      cacheKey,
      compiled,
      COMMUNITY_STATS_TTL_MS,
    );
    return compiled;
  } catch (err) {
    logger.warn(
      "[community-stats] Failed to fetch question community stats:",
      err.message,
    );
    return {};
  }
};

export const getRankAndPercentile = async (
  testId,
  attempt,
  testMeta = {},
  userCategory = null,
) => {
  // Score 0 is valid (e.g. all wrong or zero). Only skip when attempt or score is missing/NaN.
  if (
    !attempt ||
    attempt.score === undefined ||
    attempt.score === null ||
    Number.isNaN(Number(attempt.score))
  ) {
    return {
      rank: null,
      totalParticipants: 0,
      percentile: null,
      predictedRank: null,
      isCalibrated: false,
    };
  }

  // Targeted SQL query instead of loading ALL completed attempts into memory.
  // Fetch only the attempts for THIS test, sorted by score DESC, time_spent ASC.
  const revisionId = attempt.testRevisionId ?? attempt.test_revision_id ?? null;
  const cohortKey = JSON.stringify([String(testId), revisionId]);
  let testAttempts = getBoundedCache(cohortRankCache, cohortKey);

  if (!testAttempts) {
    try {
      const { pool } =
        await import("../../infrastructure/database/postgres-helpers.js");
      const { rows } = await pool.query(
        `SELECT a.id, a.user_id, a.test_id, a.score,
                COALESCE(a.time_spent, a.total_time_spent) AS time_spent,
                a.status, a.is_completed,
                NULLIF(to_jsonb(a)->>'accuracy', '')::numeric AS accuracy,
                COALESCE(
                  NULLIF(to_jsonb(a)->>'correct', '')::int,
                  NULLIF(to_jsonb(a)->>'correct_answers', '')::int
                ) AS correct_count,
                COALESCE(
                  NULLIF(to_jsonb(a)->>'wrong', '')::int,
                  NULLIF(to_jsonb(a)->>'wrong_answers', '')::int
                ) AS wrong_count,
                u.category AS user_category
         FROM attempts a
         LEFT JOIN users u ON u.id = a.user_id
         WHERE a.test_id = $1 AND (a.is_completed = true OR a.status IN ('completed', 'submitted', 'Completed', 'Submitted'))
           AND a.is_deleted IS NOT TRUE AND a.score IS NOT NULL
           AND COALESCE(lower(a.status), '') NOT IN ('abandoned', 'expired', 'revoked')
           AND a.test_revision_id IS NOT DISTINCT FROM $2::uuid
         ORDER BY COALESCE(a.score, 0)::numeric DESC, COALESCE(a.time_spent, a.total_time_spent) ASC NULLS LAST`,
        [testId, revisionId],
      );
      testAttempts = rows.map((row) => ({
        id: row.id,
        _id: row.id,
        userId: row.user_id,
        testId: row.test_id,
        test_id: row.test_id,
        category: normalizeReservationCategory(row.user_category),
        score: Number(row.score || 0),
        timeSpent: row.time_spent,
        accuracy:
          row.accuracy !== null &&
          row.accuracy !== undefined &&
          !Number.isNaN(Number(row.accuracy))
            ? Number(row.accuracy)
            : null,
        correct:
          row.correct_count !== null && row.correct_count !== undefined
            ? Number(row.correct_count)
            : null,
        wrong:
          row.wrong_count !== null && row.wrong_count !== undefined
            ? Number(row.wrong_count)
            : null,
      }));
      setBoundedCache(
        cohortRankCache,
        cohortKey,
        testAttempts,
        COHORT_RANK_TTL_MS,
      );
    } catch {
      // Fallback to dbHelpers.find scoped to this test if direct pool query fails
      const scopedAttempts = await dbHelpers.find("attempts", { testId });
      const normRevision = (v) =>
        v == null ? null : String(v).trim().toLowerCase();
      const targetRev = normRevision(revisionId);
      testAttempts = (scopedAttempts || []).filter(
        (a) =>
          (a.isCompleted === true ||
            ["completed", "submitted"].includes(
              String(a.status).toLowerCase(),
            )) &&
          a.isDeleted !== true &&
          a.is_deleted !== true &&
          a.score != null &&
          !["abandoned", "expired", "revoked"].includes(
            String(a.status).toLowerCase(),
          ) &&
          normRevision(a.testRevisionId ?? a.test_revision_id) === targetRev &&
          (idsMatch(a.testId, testId) || idsMatch(a.test_id, testId)),
      );
    }
  }

  const timeSpentOrInf = (value) => {
    if (
      value === null ||
      value === undefined ||
      value === "" ||
      typeof value === "boolean"
    ) {
      return Infinity;
    }
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : Infinity;
  };

  // Get best attempt per user (using string keys to avoid number/string mismatch)
  const userBestMap = new Map();
  testAttempts.forEach((a) => {
    const userId = a.userId || a.user_id;
    if (!userId) return;
    const key = String(userId);
    const current = userBestMap.get(key);
    if (!current) {
      userBestMap.set(key, a);
    } else {
      const curScore = Number(current.score ?? 0);
      const newScore = Number(a.score ?? 0);
      const curTime = timeSpentOrInf(current.timeSpent);
      const newTime = timeSpentOrInf(a.timeSpent);
      if (newScore > curScore || (newScore === curScore && newTime < curTime)) {
        userBestMap.set(key, a);
      }
    }
  });

  // Include the current attempt without overwriting a better attempt by the same user
  const currentUserId = attempt?.userId || attempt?.user_id;
  const attemptKey = String(currentUserId || attempt?._id || attempt?.id);
  const normalizedUserCategory = normalizeReservationCategory(userCategory);
  const candidateAttempt = {
    ...attempt,
    category: normalizedUserCategory,
  };
  const existingUserBest = userBestMap.get(attemptKey);
  if (!existingUserBest) {
    userBestMap.set(attemptKey, candidateAttempt);
  } else {
    const bestScore = Number(existingUserBest.score ?? 0);
    const candScore = Number(candidateAttempt.score ?? 0);
    const bestTime = timeSpentOrInf(existingUserBest.timeSpent);
    const candTime = timeSpentOrInf(candidateAttempt.timeSpent);
    if (
      candScore > bestScore ||
      (candScore === bestScore && candTime < bestTime)
    ) {
      userBestMap.set(attemptKey, candidateAttempt);
    }
  }

  const bestAttempts = Array.from(userBestMap.values());
  bestAttempts.sort((a, b) => {
    const scoreDiff = Number(b.score ?? 0) - Number(a.score ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    const timeA = timeSpentOrInf(a.timeSpent);
    const timeB = timeSpentOrInf(b.timeSpent);
    if (timeA === timeB) return 0;
    return timeA < timeB ? -1 : 1;
  });

  const totalParticipants = bestAttempts.length;
  let rank = 1;
  const targetScore = Number(attempt.score ?? 0);
  const targetTime = timeSpentOrInf(attempt.timeSpent);

  // Standard competition ranking (1224 ranking)
  for (const other of bestAttempts) {
    if (idsMatch(other._id || other.id, attempt._id || attempt.id)) continue;
    const otherScore = Number(other.score ?? 0);
    const otherTime = timeSpentOrInf(other.timeSpent);
    if (
      otherScore > targetScore ||
      (otherScore === targetScore && otherTime < targetTime)
    ) {
      rank++;
    }
  }

  // Category-wise ranking
  const sameCategoryAttempts = normalizedUserCategory
    ? bestAttempts.filter(
        (a) =>
          normalizeReservationCategory(a.category) === normalizedUserCategory,
      )
    : [];
  const categoryParticipants = normalizedUserCategory
    ? sameCategoryAttempts.length
    : null;
  let categoryRank = normalizedUserCategory ? 1 : null;
  for (const other of sameCategoryAttempts) {
    if (idsMatch(other._id || other.id, attempt._id || attempt.id)) continue;
    const otherScore = Number(other.score ?? 0);
    const otherTime = timeSpentOrInf(other.timeSpent);
    if (
      otherScore > targetScore ||
      (otherScore === targetScore && otherTime < targetTime)
    ) {
      categoryRank++;
    }
  }

  const liveScores = bestAttempts.map((a) => a.score);
  const percentile = rankPredictionService.calculateCohortPercentile(
    attempt.score,
    liveScores,
  );
  const totalMarks = Number(
    attempt.totalMarks ??
      attempt.total_marks ??
      testMeta.totalMarks ??
      testMeta.total_marks,
  );

  const normalizeEntryMetric = (entry) => {
    const rawCorr =
      entry.correct ?? entry.correct_answers ?? entry.correctAnswers;
    const rawWrg = entry.wrong ?? entry.wrong_answers ?? entry.wrongAnswers;
    const corr =
      rawCorr !== null &&
      rawCorr !== undefined &&
      !Number.isNaN(Number(rawCorr))
        ? Number(rawCorr)
        : null;
    const wrg =
      rawWrg !== null && rawWrg !== undefined && !Number.isNaN(Number(rawWrg))
        ? Number(rawWrg)
        : null;
    const rawAcc =
      entry.accuracy !== null &&
      entry.accuracy !== undefined &&
      !Number.isNaN(Number(entry.accuracy))
        ? Number(entry.accuracy)
        : corr !== null && wrg !== null && corr + wrg > 0
          ? Number(((corr / (corr + wrg)) * 100).toFixed(1))
          : null;
    const rawTimeVal =
      entry.timeSpent ?? entry.time_spent ?? entry.time_spent_seconds;
    const tSpent =
      rawTimeVal !== null &&
      rawTimeVal !== undefined &&
      rawTimeVal !== "" &&
      Number.isFinite(Number(rawTimeVal)) &&
      Number(rawTimeVal) >= 0
        ? Number(rawTimeVal)
        : null;
    return {
      score: Number(entry.score ?? 0),
      accuracy: rawAcc,
      correct: corr,
      wrong: wrg,
      timeSpent: tSpent,
    };
  };

  const normalizedCohort = bestAttempts.map(normalizeEntryMetric);
  const avgField = (field) => {
    const vals = normalizedCohort
      .map((item) => item[field])
      .filter((v) => v !== null && v !== undefined && Number.isFinite(v));
    if (vals.length === 0) return null;
    return Number((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(1));
  };

  const comparisonStats =
    normalizedCohort.length > 0
      ? {
          cohortCount: normalizedCohort.length,
          topper: normalizedCohort[0],
          average: {
            score: avgField("score") ?? 0,
            accuracy: avgField("accuracy"),
            correct: avgField("correct"),
            wrong: avgField("wrong"),
            timeSpent: avgField("timeSpent"),
          },
        }
      : null;

  // Category Cutoff resolution - real database data only
  const configuredCatCutoffs =
    testMeta?.category_cutoffs || testMeta?.categoryCutoffs || null;
  const hasRealCategoryCutoffs =
    configuredCatCutoffs &&
    typeof configuredCatCutoffs === "object" &&
    Object.keys(configuredCatCutoffs).length > 0;

  const rawBaseCutoff =
    testMeta?.cutoff_marks ??
    testMeta?.cutoffMarks ??
    testMeta?.passing_marks ??
    testMeta?.passingMarks ??
    null;
  const baseCutoff =
    rawBaseCutoff !== null &&
    rawBaseCutoff !== undefined &&
    !isNaN(Number(rawBaseCutoff))
      ? Number(rawBaseCutoff)
      : null;

  let cutoffs = null;
  let targetCategoryCutoff = baseCutoff;

  if (hasRealCategoryCutoffs) {
    cutoffs = {};
    for (const [cat, val] of Object.entries(configuredCatCutoffs)) {
      if (val !== null && val !== undefined && !isNaN(Number(val))) {
        cutoffs[normalizeReservationCategory(cat) ?? cat] = Number(val);
      }
    }
    if (
      normalizedUserCategory &&
      cutoffs[normalizedUserCategory] !== undefined
    ) {
      targetCategoryCutoff = cutoffs[normalizedUserCategory];
    }
  } else if (baseCutoff !== null) {
    cutoffs = { [normalizedUserCategory || "Cutoff"]: baseCutoff };
    targetCategoryCutoff = baseCutoff;
  }

  const userScore = Number(attempt.score ?? 0);
  const isCutoffCleared =
    targetCategoryCutoff !== null ? userScore >= targetCategoryCutoff : null;
  const cutoffMargin =
    targetCategoryCutoff !== null
      ? Number((userScore - targetCategoryCutoff).toFixed(2))
      : null;

  const cutoffData = {
    userCategory: normalizedUserCategory,
    categoryCutoff: targetCategoryCutoff,
    overallCutoff: baseCutoff,
    userScore,
    isCleared: isCutoffCleared,
    margin: cutoffMargin,
    categoryRank,
    categoryParticipants,
    cutoffs,
    hasCategoryCutoffs: Boolean(hasRealCategoryCutoffs),
  };

  return {
    rank,
    totalParticipants: Math.max(1, totalParticipants),
    percentile,
    predictedRank: null, // Only show real user rank, never synthetic AIR
    isCalibrated: percentile !== null,
    cutoffData,
    comparisonStats,
    rankPredictor: {
      predictedAllIndiaRank: null,
      empiricalPercentile: percentile,
      cohortSize: totalParticipants,
      totalMarks:
        Number.isFinite(totalMarks) && totalMarks > 0 ? totalMarks : null,
    },
  };
};

export const buildResultPayload = (
  test,
  attempt,
  questions,
  testIdFallback,
  rankData,
  communityStatsMap = {},
) => {
  const answers = Array.isArray(attempt?.answers) ? attempt.answers : [];
  const answerByQuestionId = new Map();
  const answerByQuestionIndex = new Map();
  for (const entry of answers) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.questionId !== undefined && entry.questionId !== null) {
      const key = String(entry.questionId).trim();
      if (!answerByQuestionId.has(key)) {
        answerByQuestionId.set(key, entry);
      }
      const lowerKey = key.toLowerCase();
      if (!answerByQuestionId.has(lowerKey)) {
        answerByQuestionId.set(lowerKey, entry);
      }
    } else if (entry.questionIndex !== undefined) {
      const idxKey = Number(entry.questionIndex);
      if (!answerByQuestionIndex.has(idxKey)) {
        answerByQuestionIndex.set(idxKey, entry);
      }
    }
  }

  const findAnswerEntry = (q, idx) => {
    const qid = getQuestionId(q);
    if (qid !== null && qid !== undefined) {
      const qidStr = String(qid).trim();
      const byId =
        answerByQuestionId.get(qidStr) ??
        answerByQuestionId.get(qidStr.toLowerCase());
      if (byId) return byId;
    }
    return answerByQuestionIndex.get(idx) ?? null;
  };

  const markedSet = new Set(
    Array.isArray(attempt?.markedForReview)
      ? attempt.markedForReview.map((v) => String(v).trim().toLowerCase())
      : [],
  );

  const fallbackQuestionCount =
    questions.length > 0
      ? questions.length
      : Number(test?.totalQuestions ?? test?.total_questions ?? 0);

  const rawTestMarksPerQ =
    test?.marksPerQuestion ??
    test?.positiveMarks ??
    test?.positive_marks ??
    test?.marks_per_question;
  const parsedTestMarksPerQ =
    rawTestMarksPerQ !== undefined &&
    rawTestMarksPerQ !== null &&
    rawTestMarksPerQ !== "" &&
    typeof rawTestMarksPerQ !== "boolean" &&
    Number.isFinite(Number(rawTestMarksPerQ)) &&
    Number(rawTestMarksPerQ) > 0
      ? Number(rawTestMarksPerQ)
      : 0;
  const rawTestTotalMarks = Number(test?.totalMarks ?? test?.total_marks ?? 0);
  const defaultMarksPerQ =
    parsedTestMarksPerQ > 0
      ? parsedTestMarksPerQ
      : rawTestTotalMarks > 0 && fallbackQuestionCount > 0
        ? rawTestTotalMarks / fallbackQuestionCount
        : 2;

  const testDefaultNeg = resolveNegativeMarking(test, undefined);
  const defaultNegativeMarks = resolveQuestionMarks(
    {},
    { marksPerQuestion: defaultMarksPerQ, negativeMarking: testDefaultNeg },
  ).negative;

  const questionIdMap = new Map(
    questions.map((question) => [
      String(getQuestionId(question)),
      getPublicResponseId(
        dbHelpers,
        "questions",
        question,
        getQuestionId(question),
      ),
    ]),
  );

  const userAnswers = [];
  const questionsWithAnswers = questions.map((q, idx) => {
    const found = findAnswerEntry(q, idx);
    const resolvedCorrect = getCorrectOption(q);
    const { positive: qMarks, negative: qNeg } = resolveQuestionMarks(q, {
      marksPerQuestion: defaultMarksPerQ,
      negativeMarking: testDefaultNeg,
    });

    const selectedOption =
      found &&
      found.selectedOption !== undefined &&
      found.selectedOption !== null
        ? found.selectedOption
        : null;
    const selectedOptionIds = Array.isArray(found?.selectedOptionIds)
      ? found.selectedOptionIds
      : null;
    const isUnattempted = found
      ? found.isUnattempted !== undefined
        ? Boolean(found.isUnattempted)
        : selectedOption === null &&
          (!selectedOptionIds || selectedOptionIds.length === 0)
      : true;
    const isCorrect = found ? Boolean(found.isCorrect) : false;
    const isWrong = found
      ? found.isWrong !== undefined
        ? Boolean(found.isWrong)
        : !isUnattempted && !isCorrect
      : false;
    const rawTime =
      found?.timeSpent ??
      found?.timeTaken ??
      found?.time_spent ??
      found?.time_taken;
    const timeSpent =
      rawTime !== undefined &&
      rawTime !== null &&
      rawTime !== "" &&
      typeof rawTime !== "boolean" &&
      Number.isFinite(Number(rawTime)) &&
      Number(rawTime) >= 0
        ? Number(rawTime)
        : null;
    const rawMarksObtained =
      found?.marksObtained ?? found?.marks_obtained ?? found?.delta;
    const marksObtained =
      rawMarksObtained !== undefined &&
      rawMarksObtained !== null &&
      rawMarksObtained !== "" &&
      typeof rawMarksObtained !== "boolean" &&
      Number.isFinite(Number(rawMarksObtained))
        ? Number(rawMarksObtained)
        : isUnattempted
          ? 0
          : isCorrect
            ? qMarks
            : qNeg === 0
              ? 0
              : -qNeg;

    const publicQuestionId = getPublicResponseId(
      dbHelpers,
      "questions",
      q,
      getQuestionId(q),
    );
    const qIdRaw = getQuestionId(q);

    userAnswers.push({
      questionId: publicQuestionId,
      selectedOption,
      selectedOptionIds,
      isCorrect,
      isWrong,
      isUnattempted,
      marksObtained,
      timeSpent,
      timeTaken: timeSpent,
    });

    const qIdKey = String(qIdRaw ?? q.id ?? "");
    const qAltKey = q.question_number ? `q_${q.question_number}` : null;
    const communityStats =
      communityStatsMap[qIdKey] ??
      communityStatsMap[String(q.id)] ??
      (qAltKey ? communityStatsMap[qAltKey] : null) ??
      communityStatsMap[`idx_${idx}`] ??
      null;

    return {
      id: publicQuestionId,
      text: getQuestionText(q),
      questionText: getQuestionText(q),
      imageUrl: q.imageUrl ?? q.image_url ?? null,
      questionNumber: q.questionNumber ?? q.question_number ?? idx + 1,
      questionType: getQuestionType(q),
      optionIds: getQuestionOptionIds(q),
      correctOptionIds: getQuestionCorrectOptionIds(q),
      passage: q.passage ?? q.passageText ?? q.comprehension ?? null,
      passageHi: q.passageHi ?? q.passage_hi ?? null,
      passageTitle: q.passageTitle ?? null,
      passageId: q.passageId ?? q.passage_id ?? null,
      directions: q.directions ?? null,
      directionsHi: q.directionsHi ?? q.directions_hi ?? null,
      questionFormat: q.questionFormat ?? q.question_format ?? null,
      options: getQuestionOptions(q),
      correctOption: resolvedCorrect,
      correctAnswer: resolvedCorrect,
      correct_option: resolvedCorrect,
      correct: resolvedCorrect,
      userAnswer: selectedOption,
      selectedOptionIds,
      isCorrect,
      isWrong,
      isUnattempted,
      marksObtained,
      timeSpent,
      timeTaken: timeSpent,
      section: q.section || q.subject || "General",
      sectionPath: q.sectionPath ?? q.section_path ?? null,
      moduleName:
        q.moduleName ??
        q.module_name ??
        (q.sourceConfig ?? q.source_config)?.moduleName ??
        (q.sourceConfig ?? q.source_config)?.module_name ??
        null,
      moduleNumber:
        q.moduleNumber ??
        q.module_number ??
        (q.sourceConfig ?? q.source_config)?.moduleNumber ??
        (q.sourceConfig ?? q.source_config)?.module_number ??
        null,
      subject: q.subject || q.section || "General",
      topic: q.topic || q.topicName || null,
      chapter: q.chapter || q.chapterName || null,
      subtopic: q.subtopic || null,
      difficulty: q.difficulty || "Medium",
      ...getReviewSpeedGuidance(q),
      explanation: q.explanation || "",
      marks: qMarks,
      negativeMarks: qNeg,
      communityStats,
      questionTextHi: q.questionTextHi || q.question_text_hi || null,
      optionsHi: q.optionsHi || q.options_hi || null,
      explanationHi: q.explanationHi || q.explanation_hi || null,
      isMarked:
        markedSet.has(String(idx)) ||
        (qIdRaw !== null &&
          qIdRaw !== undefined &&
          markedSet.has(String(qIdRaw).trim().toLowerCase())) ||
        (publicQuestionId !== null &&
          publicQuestionId !== undefined &&
          markedSet.has(String(publicQuestionId).trim().toLowerCase())),
    };
  });

  const totalQuestions = Number(
    attempt?.totalQuestions ??
      attempt?.total_questions ??
      fallbackQuestionCount,
  );

  const correct = Number(
    attempt?.correct ??
      attempt?.correctAnswers ??
      attempt?.correct_answers ??
      0,
  );
  const wrong = Number(
    attempt?.wrong ?? attempt?.wrongAnswers ?? attempt?.wrong_answers ?? 0,
  );
  const unattempted = Number(
    attempt?.unattempted ??
      attempt?.skippedQuestions ??
      attempt?.skipped_questions ??
      Math.max(totalQuestions - correct - wrong, 0),
  );

  const computedAccuracy =
    correct + wrong > 0
      ? Number(((correct / (correct + wrong)) * 100).toFixed(1))
      : 0;
  const accuracy = Number(attempt?.accuracy ?? computedAccuracy);

  const explicitDurationSeconds =
    test?.durationSeconds ??
    test?.duration_seconds ??
    attempt?.durationSeconds ??
    attempt?.duration_seconds;
  const totalTime =
    explicitDurationSeconds !== undefined &&
    explicitDurationSeconds !== null &&
    explicitDurationSeconds !== "" &&
    Number.isFinite(Number(explicitDurationSeconds)) &&
    Number(explicitDurationSeconds) > 0
      ? Number(explicitDurationSeconds)
      : Number(test?.duration ?? attempt?.duration ?? 60) * 60;

  const rawPercentile = rankData?.percentile ?? attempt?.percentile ?? null;
  const percentile =
    rawPercentile !== null &&
    rawPercentile !== undefined &&
    rawPercentile !== "" &&
    typeof rawPercentile !== "boolean" &&
    Number.isFinite(Number(rawPercentile))
      ? Number(rawPercentile)
      : null;

  return {
    attemptId: getPublicResponseId(
      dbHelpers,
      "attempts",
      attempt,
      attempt?._id || attempt?.id || null,
    ),
    testId: getPublicResponseId(
      dbHelpers,
      "tests",
      test,
      attempt?.testId || test?._id || test?.id || testIdFallback,
    ),
    testSeriesId: getTestSeriesId(attempt) || getTestSeriesId(test),
    seriesId: getTestSeriesId(attempt) || getTestSeriesId(test),
    testTitle: attempt?.testTitle || test?.title || null,
    score: Number(attempt?.score ?? 0),
    totalMarks: Number(
      attempt?.totalMarks ??
        attempt?.total_marks ??
        test?.totalMarks ??
        test?.total_marks ??
        (questionsWithAnswers.length > 0
          ? questionsWithAnswers.reduce((s, q) => s + (Number(q.marks) || 0), 0)
          : totalQuestions * defaultMarksPerQ),
    ),
    marksPerQuestion: defaultMarksPerQ,
    positiveMarks: defaultMarksPerQ,
    negativeMarks: defaultNegativeMarks,
    totalQuestions,
    correct,
    wrong,
    unattempted,
    accuracy: Number.isFinite(accuracy) ? accuracy : 0,
    timeSpent: Number(attempt?.timeSpent ?? 0),
    answeringTimeSeconds: Number.isSafeInteger(
      attempt?.metadata?.answeringTimeSeconds,
    )
      ? attempt.metadata.answeringTimeSeconds
      : null,
    totalTime,
    rank: rankData?.rank || attempt?.rank || null,
    totalParticipants: Number(
      rankData?.totalParticipants || attempt?.totalParticipants || 0,
    ),
    percentile,
    predictedRank: rankData?.predictedRank || null,
    isCalibrated: Boolean(rankData?.isCalibrated),
    cutoffData: rankData?.cutoffData || null,
    comparisonStats: rankData?.comparisonStats || null,
    rankPredictor: rankData?.rankPredictor || null,
    categoryRank: rankData?.cutoffData?.categoryRank || null,
    categoryParticipants: rankData?.cutoffData?.categoryParticipants || null,
    sectionTimers: attempt?.sectionTimers || {},
    currentSection: attempt?.currentSection || null,
    questions: questionsWithAnswers,
    userAnswers,
    answers: Array.isArray(attempt?.answers)
      ? attempt.answers.map((entry) => ({
          ...entry,
          questionId:
            questionIdMap.get(String(entry?.questionId)) ?? entry?.questionId,
        }))
      : [],
    submittedAt: attempt?.submittedAt || attempt?.createdAt || null,
  };
};

/**
 * Sanitize a test object into a clean public DTO, dropping internal
 * moderation, reviewer notes, soft-delete, proctoring internals, and content storage paths.
 */
function publicNumericValue(value) {
  if (
    typeof value !== "number" &&
    !(typeof value === "string" && value.trim() !== "")
  ) {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function toPublicTestDTO(test) {
  if (!test) return null;
  const internalId = test.id ?? test._id;
  if (isComingSoonAnnouncement(test)) return toAnnouncementDTO(test);
  const duration = publicNumericValue(test.duration);
  const totalMarks = publicNumericValue(
    test.totalMarks ?? test.total_marks ?? test.marks,
  );
  const rawNegativeMarking = test.negativeMarking ?? test.negative_marking;
  const negativeMarks =
    publicNumericValue(test.negativeMarks ?? test.negative_marks) ??
    publicNumericValue(rawNegativeMarking) ??
    (rawNegativeMarking === false ? 0 : null);
  const negativeMarking =
    typeof rawNegativeMarking === "boolean"
      ? rawNegativeMarking
      : negativeMarks === null
        ? null
        : negativeMarks !== 0;
  return {
    id: internalId,
    _id: test._id ?? test.id,
    public_id: test.public_id ?? test.publicId ?? null,
    slug: test.slug || null,
    title: test.title || test.name || "",
    name: test.name || test.title || "",
    description: test.description || "",
    category: test.category || "",
    subCategory:
      test.subCategory || test.sub_category || test.subcategory || "",
    subcategory:
      test.subcategory || test.subCategory || test.sub_category || "",
    categoryId: test.categoryId || test.category_id || null,
    testCategoryId: test.testCategoryId || test.test_category_id || null,
    test_category_id: test.test_category_id || test.testCategoryId || null,
    category_id: test.category_id || test.categoryId || null,
    categoryPathIds: Array.isArray(test.categoryPathIds)
      ? test.categoryPathIds
      : Array.isArray(test.category_path_ids)
        ? test.category_path_ids
        : [],
    category_path_ids: Array.isArray(test.category_path_ids)
      ? test.category_path_ids
      : Array.isArray(test.categoryPathIds)
        ? test.categoryPathIds
        : [],
    categoryPathNames: Array.isArray(test.categoryPathNames)
      ? test.categoryPathNames
      : Array.isArray(test.category_path_names)
        ? test.category_path_names
        : [],
    category_path_names: Array.isArray(test.category_path_names)
      ? test.category_path_names
      : Array.isArray(test.categoryPathNames)
        ? test.categoryPathNames
        : [],
    subjectId: test.subjectId || test.subject_id || null,
    subject_id: test.subject_id || test.subjectId || null,
    subCategoryId: test.subCategoryId || test.sub_category_id || null,
    sub_category_id: test.sub_category_id || test.subCategoryId || null,
    categorySlug: test.categorySlug || test.category_slug || null,
    subCategorySlug: test.subCategorySlug || test.sub_category_slug || null,
    seriesId: test.seriesId || test.series_id || null,
    series_id: test.series_id || test.seriesId || null,
    testSeriesId:
      test.testSeriesId ||
      test.test_series_id ||
      test.seriesId ||
      test.series_id ||
      null,
    examId: test.examId || test.exam_id || null,
    exam_id: test.exam_id || test.examId || null,
    stageId: test.stageId || test.stage_id || null,
    stage_id: test.stage_id || test.stageId || null,
    stages: Array.isArray(test.stages)
      ? test.stages
      : test.stages
        ? [test.stages]
        : [],
    type: test.type || "Mock",
    catalogKind: classifyCatalogTest(test),
    testType: test.testType || test.test_type || test.type || "Mock",
    isPro: Boolean(
      test.isPro || test.is_pro || test.isProPass || test.is_pro_pass,
    ),
    is_pro: Boolean(
      test.is_pro || test.isPro || test.is_pro_pass || test.isProPass,
    ),
    isFree: Boolean(
      test.isFree ||
      test.is_free ||
      test.type === "Free" ||
      test.type === "free",
    ),
    is_free: Boolean(
      test.is_free ||
      test.isFree ||
      test.type === "Free" ||
      test.type === "free",
    ),
    price: Number(test.price) || 0,
    difficulty: test.difficulty || "Medium",
    duration,
    marks: totalMarks,
    totalMarks,
    totalQuestions:
      Number(
        test.totalQuestions ||
          test.total_questions ||
          test.questionsCount ||
          (Array.isArray(test.questions) ? test.questions.length : 0),
      ) || 0,
    passingMarks: publicNumericValue(test.passingMarks ?? test.passing_marks),
    negativeMarks,
    marksPerQuestion: publicNumericValue(
      test.marksPerQuestion ?? test.marks_per_question,
    ),
    negativeMarking,
    tags: Array.isArray(test.tags) ? test.tags : [],
    rating: publicNumericValue(test.rating),
    totalAttempts: Number(test.totalAttempts || test.total_attempts) || 0,
    languages: Array.isArray(test.languages)
      ? test.languages
      : ["English", "Hindi"],
    instructions: test.instructions || "",
    isLive: Boolean(test.isLive || test.is_live),
    is_live: Boolean(test.is_live || test.isLive),
    startTime:
      test.startTime ||
      test.start_time ||
      test.scheduledAt ||
      test.scheduled_at ||
      null,
    endTime:
      test.endTime ||
      test.end_time ||
      test.scheduledEnd ||
      test.scheduled_end ||
      null,
    scheduledAt:
      test.scheduledAt ||
      test.scheduled_at ||
      test.startTime ||
      test.start_time ||
      null,
    registrationEndTime:
      test.registrationEndTime || test.registration_end_time || null,
    allowLateJoin: test.allowLateJoin ?? test.allow_late_join ?? true,
    isComingSoon: Boolean(test.isComingSoon || test.is_coming_soon),
    is_coming_soon: Boolean(test.is_coming_soon || test.isComingSoon),
    comingSoonDate: test.comingSoonDate || test.coming_soon_date || null,
    status: test.status || "published",
    isActive: test.isActive ?? test.is_active ?? true,
    is_active: test.is_active ?? test.isActive ?? true,
    year: test.year || null,
    pyqYear: test.pyqYear ?? test.pyq_year ?? null,
    isPyq: Boolean(test.isPyq ?? test.is_pyq),
    is_pyq: Boolean(test.is_pyq ?? test.isPyq),
    image: test.image || null,
    thumbnail: test.thumbnail || null,
    icon: test.icon || null,
    banner: test.banner || null,
    sections: Array.isArray(test.sections) ? test.sections : [],
    timingPolicy:
      duration > 0
        ? resolveTimingPolicy(
            test,
            Array.isArray(test.sections) ? test.sections : [],
          )
        : null,
    createdAt: test.createdAt || test.created_at || null,
    updatedAt: test.updatedAt || test.updated_at || null,
  };
}
