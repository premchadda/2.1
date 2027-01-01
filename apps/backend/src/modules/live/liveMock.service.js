import { isComingSoonAnnouncement } from "../tests/publicCatalogCounts.js";
/**
 * Live Mock Infrastructure Service
 *
 * Manages live mock tests:
 * - Real-time test sessions
 * - Timer management
 * - Anti-cheat measures
 * - Live leaderboard
 * - Results publication
 */

import { computeContestAttemptDeadline } from "../../shared/utils/timingPolicy.js";
import { createHash } from "node:crypto";
import {
  getQuestionType,
  resolveQuestionMarks,
} from "../../shared/utils/scoreAttempt.js";
import {
  extractQuestionsFromRevisionSnapshot,
  fetchPinnedAttemptQuestions,
  fetchQuestionsByTestId,
  fetchTestQuestions,
  getCorrectOption,
  getQuestionText,
  sanitizeOptions,
  sanitizeQuestionForAttempt,
} from "../tests/test.helpers.js";
import {
  getQuestionCorrectOptionIds,
  getQuestionOptionIds,
  getQuestionOptions,
  getQuestionSourceIdentity,
} from "../questions/questionOptionIdentity.js";
import {
  isAttemptClosed,
  normalizeAttemptStatus,
} from "../attempts/attemptGuards.js";
import {
  AttemptRevisionUnavailable,
  persistAttemptSnapshot,
  resolveAttemptStartRevision,
} from "../tests/attemptRevisionContext.js";
import {
  answerPosition,
  attemptQuestionId,
  getAnswer,
  isAnswerVersion,
  liveError,
  normalizeLiveAnswer,
  normalizeLiveAnswers,
  scoreLiveResponse,
} from "./liveAttemptAnswers.js";

const resolveLiveNegativeMarking = (config) => {
  if (!config || typeof config !== "object") return undefined;
  const primary =
    config.negative_marking !== undefined && config.negative_marking !== null
      ? config.negative_marking
      : config.negativeMarking;
  if (primary === false) return 0;
  if (
    primary !== undefined &&
    primary !== null &&
    typeof primary !== "boolean" &&
    String(primary).trim() !== ""
  ) {
    const num = Number(primary);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  const fallback =
    config.negative_marks !== undefined && config.negative_marks !== null
      ? config.negative_marks
      : config.negativeMarks;
  if (
    fallback !== undefined &&
    fallback !== null &&
    typeof fallback !== "boolean" &&
    String(fallback).trim() !== ""
  ) {
    const num = Number(fallback);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  return undefined;
};

const CLOZE_BLANK_PATTERN = /\{\{blank:([0-9]+)\}\}/g;

const parseJsonSafe = (value, fallback) => {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
};

const extractBlankKeys = (...values) => {
  const seen = new Set();
  const keys = [];
  const pushKey = (raw) => {
    if (raw === undefined || raw === null) return;
    const key = String(raw).trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    keys.push(key);
  };

  for (const value of values) {
    if (Array.isArray(value)) {
      value.forEach(pushKey);
      continue;
    }
    if (typeof value === "string" && value) {
      for (const match of value.matchAll(CLOZE_BLANK_PATTERN)) {
        pushKey(match[1]);
      }
    }
  }

  return keys.sort((a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return a.localeCompare(b);
  });
};

const computeLiveQuestionRevisionId = (question) => {
  const identity = getQuestionSourceIdentity(question);
  const optionIds = getQuestionOptionIds(question);
  const en = getQuestionOptions(question);
  const hi = question.optionsHi ?? question.options_hi;
  const options = optionIds.map((id, idx) => [id, en[idx], hi?.[idx] ?? null]);
  options.sort(([left], [right]) => left.localeCompare(right));
  return createHash("sha256")
    .update(
      JSON.stringify([
        identity,
        getQuestionText(question),
        question.questionTextHi ?? question.question_text_hi ?? null,
        options,
        getQuestionType(question),
        question.questionFormat ?? question.question_format ?? null,
        question.directions ?? null,
        question.directionsHi ?? question.directions_hi ?? null,
        question.passageId ?? question.passage_id ?? null,
        question.imageAssetId ?? question.image_asset_id ?? null,
        question.imageUrl ?? question.image_url ?? question.image ?? null,
      ]),
    )
    .digest("hex");
};

const serializeLiveQuestion = (row, index, { stripSolutions = true } = {}) => {
  const rawOptions = parseJsonSafe(row.options, []);
  const rawOptionsHi = parseJsonSafe(row.options_hi ?? row.optionsHi, null);
  const rawOptionIds = parseJsonSafe(row.option_ids ?? row.optionIds, null);
  const rawCorrectOptionIds = parseJsonSafe(
    row.correct_option_ids ?? row.correctOptionIds,
    null,
  );
  const sourceConfig = parseJsonSafe(
    row.source_config ?? row.sourceConfig,
    null,
  );
  const rowMetadata = parseJsonSafe(row.metadata, null);

  const normalizedInput = {
    ...row,
    options: rawOptions,
    optionsHi: rawOptionsHi,
    options_hi: rawOptionsHi,
    optionIds: rawOptionIds,
    option_ids: rawOptionIds,
    correctOptionIds: rawCorrectOptionIds,
    correct_option_ids: rawCorrectOptionIds,
    sourceConfig,
    source_config: sourceConfig,
  };

  const questionText = getQuestionText(normalizedInput);
  const questionTextHi = row.question_text_hi ?? row.questionTextHi ?? null;
  const optionIds = getQuestionOptionIds(normalizedInput);
  const canonicalOptions = getQuestionOptions(normalizedInput);
  const safeOptions = sanitizeOptions(canonicalOptions);
  const safeOptionsHi = Array.isArray(rawOptionsHi)
    ? sanitizeOptions(rawOptionsHi)
    : null;
  const questionType = getQuestionType(normalizedInput);
  const questionFormat = row.question_format ?? row.questionFormat ?? null;
  const passageId = row.passage_id ?? row.passageId ?? null;
  const passage = row.passage_content ?? row.passage ?? null;
  const passageHi =
    row.passage_content_hi ?? row.passageHi ?? row.passage_hi ?? null;
  const passageTitle = row.passage_title ?? row.passageTitle ?? null;
  const directions = row.directions ?? null;
  const directionsHi = row.directions_hi ?? row.directionsHi ?? null;

  const rawClozeMeta =
    row.cloze_metadata ??
    row.clozeMetadata ??
    rowMetadata?.cloze ??
    sourceConfig?.cloze ??
    null;
  const blankKeys = extractBlankKeys(
    row.passage_blanks,
    row.passageBlanks,
    rawClozeMeta?.blankKeys,
    rawClozeMeta?.blanks,
    passage,
    passageHi,
    questionText,
    questionTextHi,
    directions,
    directionsHi,
  );
  const isCloze =
    questionFormat === "cloze" || blankKeys.length > 0 || Boolean(rawClozeMeta);
  const clozeMetadata = isCloze
    ? {
        ...(typeof rawClozeMeta === "object" && rawClozeMeta !== null
          ? rawClozeMeta
          : {}),
        format: questionFormat || "cloze",
        blankKeys,
        blanks: blankKeys,
        blankCount: blankKeys.length,
      }
    : null;

  const questionVersionId =
    row.question_version_id ?? row.questionVersionId ?? null;
  const questionVersionNumber =
    row.question_version_number ??
    row.questionVersionNumber ??
    row.version ??
    null;
  const questionRevisionId =
    row.question_revision_id ??
    row.questionRevisionId ??
    computeLiveQuestionRevisionId({
      ...normalizedInput,
      questionFormat,
      directions,
      directionsHi,
      passageId,
    });

  const baseQuestion = {
    id: row.id,
    publicId: row.public_id ?? row.publicId ?? null,
    public_id: row.public_id ?? row.publicId ?? null,
    publicIdUuid: row.public_id_uuid ?? row.publicIdUuid ?? null,
    public_id_uuid: row.public_id_uuid ?? row.publicIdUuid ?? null,
    externalQuestionId:
      row.external_question_id ?? row.externalQuestionId ?? null,
    external_question_id:
      row.external_question_id ?? row.externalQuestionId ?? null,
    questionNumber: row.question_number ?? row.questionNumber ?? index + 1,
    question_number: row.question_number ?? row.questionNumber ?? index + 1,
    orderIndex: row.order_index ?? row.orderIndex ?? index,
    order_index: row.order_index ?? row.orderIndex ?? index,
    text: questionText,
    questionText,
    question_text: questionText,
    questionTextHi,
    question_text_hi: questionTextHi,
    options: Array.isArray(safeOptions) ? safeOptions : [],
    optionsHi: safeOptionsHi,
    options_hi: safeOptionsHi,
    optionIds,
    option_ids: optionIds,
    type: questionType,
    questionType,
    question_type: row.question_type ?? questionType,
    questionFormat,
    question_format: questionFormat,
    isCloze,
    clozeMetadata,
    cloze_metadata: clozeMetadata,
    passageBlanks: blankKeys,
    passage_blanks: blankKeys,
    directions,
    directionsHi,
    directions_hi: directionsHi,
    passageId,
    passage_id: passageId,
    passage,
    passageHi,
    passage_hi: passageHi,
    passageTitle,
    passage_title: passageTitle,
    questionVersionId,
    question_version_id: questionVersionId,
    questionVersionNumber,
    question_version_number: questionVersionNumber,
    version: questionVersionNumber,
    questionRevisionId,
    question_revision_id: questionRevisionId,
    marks: Number(row.marks ?? 1),
    negativeMarks: Number(row.negative_marks ?? row.negativeMarks ?? 0),
    negative_marks: Number(row.negative_marks ?? row.negativeMarks ?? 0),
    difficulty: row.difficulty ?? "medium",
    section: row.section_name ?? row.section ?? null,
    sectionId: row.section_id ?? row.sectionId ?? null,
    section_id: row.section_id ?? row.sectionId ?? null,
    sectionPath: row.section_path ?? row.sectionPath ?? null,
    section_path: row.section_path ?? row.sectionPath ?? null,
    sectionLevel: row.section_level ?? row.sectionLevel ?? null,
    section_level: row.section_level ?? row.sectionLevel ?? null,
    subjectId: row.subject_id ?? row.subjectId ?? null,
    subject_id: row.subject_id ?? row.subjectId ?? null,
    chapterId: row.chapter_id ?? row.chapterId ?? null,
    chapter_id: row.chapter_id ?? row.chapterId ?? null,
    topicId: row.topic_id ?? row.topicId ?? null,
    topic_id: row.topic_id ?? row.topicId ?? null,
    subtopicId: row.subtopic_id ?? row.subtopicId ?? null,
    subtopic_id: row.subtopic_id ?? row.subtopicId ?? null,
    imageAssetId: row.image_asset_id ?? row.imageAssetId ?? null,
    image_asset_id: row.image_asset_id ?? row.imageAssetId ?? null,
    imageUrl: row.image_url ?? row.imageUrl ?? row.image ?? null,
    image_url: row.image_url ?? row.imageUrl ?? row.image ?? null,
  };

  if (stripSolutions) {
    return sanitizeQuestionForAttempt(baseQuestion);
  }

  const resolvedCorrect = getCorrectOption(normalizedInput);
  const correctOptionIds = getQuestionCorrectOptionIds(normalizedInput);
  return {
    ...baseQuestion,
    options: Array.isArray(canonicalOptions) ? canonicalOptions : [],
    optionsHi: Array.isArray(rawOptionsHi) ? rawOptionsHi : null,
    options_hi: Array.isArray(rawOptionsHi) ? rawOptionsHi : null,
    correctOption: resolvedCorrect,
    correct_option: resolvedCorrect,
    correctAnswer: resolvedCorrect,
    correct_answer: resolvedCorrect,
    correctOptionIds,
    correct_option_ids: correctOptionIds,
    explanation: row.explanation ?? null,
    explanationHi: row.explanation_hi ?? row.explanationHi ?? null,
    explanation_hi: row.explanation_hi ?? row.explanationHi ?? null,
    solutionImageUrl: row.solution_image_url ?? row.solutionImageUrl ?? null,
    solution_image_url: row.solution_image_url ?? row.solutionImageUrl ?? null,
  };
};

const withLiveClient = async (run, { transaction = false } = {}) => {
  const { pool } =
    await import("../../infrastructure/database/postgres-helpers.js");
  const client = await pool.connect();
  try {
    if (transaction) await client.query("BEGIN");
    const result = await run(client);
    if (transaction) await client.query("COMMIT");
    return result;
  } catch (error) {
    if (transaction) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original error if the connection is already gone.
      }
    }
    throw error;
  } finally {
    client.release();
  }
};

const record = (value) => {
  const data = parseJsonSafe(value, {});
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
};

const withoutLiveSessionSecrets = ({
  questions: _questions,
  answers: _answers,
  solutions: _solutions,
  question_results: _questionResults,
  metadata: _metadata,
  ...session
}) => session;

const getAttemptMeta = (attempt) => record(attempt?.metadata);
const answerVersionMap = (raw) => new Map(Object.entries(record(raw)));
const getLiveBlueprint = (attempt) =>
  getAttemptMeta(attempt).liveBlueprint ?? null;
const getAttemptStartedAt = (attempt) => {
  const value = attempt.live_started_at ?? attempt.started_at;
  return value ? new Date(value) : null;
};
const getDeadline = (session, attempt) => {
  const blueprint = getLiveBlueprint(attempt);
  return computeContestAttemptDeadline({
    startedAt: getAttemptStartedAt(attempt),
    durationSeconds:
      Number(blueprint ? blueprint.duration : session?.duration) * 60,
    contestEnd: blueprint ? blueprint.endTime : session?.end_time,
  });
};

const getLegacyLiveQuestions = async (client, testId) => {
  const { rows } = await client.query(
    `
        SELECT q.*,
               COALESCE(NULLIF(tq.question_number, 0), q.question_number) AS question_number,
               COALESCE(NULLIF(tq.order_index, 0), NULLIF(tq.question_number, 0), q.question_number) AS order_index,
               tq.section_id AS section_id,
               COALESCE(tq.marks, q.marks) AS marks,
               COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks,
               ts.name AS section_name,
               ts.path AS section_path,
               ts.component_level AS section_level,
               version.id AS question_version_id,
               version.version_number AS question_version_number,
               p.content AS passage_content,
               p.content_hi AS passage_content_hi,
               p.title AS passage_title,
               pb.blank_keys AS passage_blanks
        FROM test_questions tq
        JOIN questions q ON q.id = tq.question_id
        LEFT JOIN passages p
          ON p.id = q.passage_id AND COALESCE(p.is_active, true)
        LEFT JOIN test_sections ts
          ON ts.id = tq.section_id AND (ts.test_id IS NULL OR ts.test_id = $1)
        LEFT JOIN LATERAL (
          SELECT id, version_number
          FROM question_versions
          WHERE question_id = q.id AND is_current = true
          ORDER BY version_number DESC
          LIMIT 1
        ) version ON true
        LEFT JOIN LATERAL (
          SELECT ARRAY_AGG(
            blank_key
            ORDER BY NULLIF(regexp_replace(blank_key, '[^0-9]', '', 'g'), '')::int NULLS LAST, blank_key
          ) AS blank_keys
          FROM passage_blanks
          WHERE passage_id = q.passage_id
        ) pb ON q.passage_id IS NOT NULL
        WHERE tq.test_id = $1
          AND COALESCE(tq.is_active, true)
          AND COALESCE(tq.is_deleted, false) = false
          AND COALESCE(q.is_active, true)
          AND COALESCE(q.is_deleted, false) = false
        ORDER BY COALESCE(NULLIF(tq.order_index, 0), NULLIF(tq.question_number, 0), q.question_number) NULLS LAST,
                 tq.question_number NULLS LAST,
                 q.id
      `,
    [testId],
  );
  return rows;
};

const attemptSql = `SELECT *, started_at AT TIME ZONE 'UTC' AS live_started_at FROM attempts WHERE user_id = $1 AND test_id = $2
    AND is_active = true AND NOT COALESCE(is_deleted, false)
    AND (metadata->>'liveSessionId' IS NULL OR metadata->>'liveSessionId' = $3::text)
    ORDER BY id DESC LIMIT 1 FOR UPDATE`;

const findAttempt = async (client, userId, session) =>
  (await client.query(attemptSql, [userId, session.test_id, session.id]))
    .rows[0] || null;

const assertSessionOpen = (session, now, { registration = false } = {}) => {
  if (
    session.test_is_active === false ||
    (session.test_status &&
      !["published", "active", "scheduled", "live"].includes(
        session.test_status,
      ))
  ) {
    throw liveError(
      "Live test is not available",
      "LIVE_TEST_NOT_AVAILABLE",
      404,
    );
  }
  if (!registration && isComingSoonAnnouncement(session)) {
    throw liveError("This test is coming soon", "TEST_COMING_SOON", 409);
  }
  if (session.is_active === false) {
    throw liveError("Live test is not active", "LIVE_TEST_NOT_ACTIVE");
  }
  if (
    !(registration && isComingSoonAnnouncement(session)) &&
    session.end_time &&
    new Date(session.end_time) <= now
  ) {
    throw liveError("Live test has ended", "LIVE_TEST_EXPIRED");
  }
};

const lockLiveSession = async (client, session, service) => {
  await client.query("SELECT pg_advisory_xact_lock(1508391151, $1::integer)", [
    session.id,
  ]);
  return service.getById(String(session.id), client);
};

const ensureRegistrationSpace = async (client, session) => {
  if (session.registration_open === false) {
    throw liveError(
      "Live test registration is closed",
      "LIVE_REGISTRATION_CLOSED",
    );
  }
  const { rows } = await client.query(
    "SELECT trstprep_internal.live_registration_has_capacity($1) AS has_capacity",
    [session.id],
  );
  if (rows[0]?.has_capacity !== true) {
    throw liveError("Live test is full", "LIVE_TEST_FULL");
  }
};

const insertAttempt = async (client, userId, session, start) =>
  (
    await client.query(
      `INSERT INTO attempts (user_id, test_id, status, is_active, started_at, start_time, metadata, created_at, updated_at)
     VALUES ($1, $2, $3, true, CASE WHEN $4::boolean THEN timezone('UTC', clock_timestamp()) ELSE NULL END,
             timezone('UTC', clock_timestamp()), jsonb_build_object('liveSessionId', $5::int), NOW(), NOW())
     RETURNING *, started_at AT TIME ZONE 'UTC' AS live_started_at`,
      [
        userId,
        session.test_id,
        start ? "in_progress" : "not_started",
        start,
        session.id,
      ],
    )
  ).rows[0];

const freezeQuestions = async (
  client,
  userId,
  session,
  attempt,
  { legacy = false } = {},
) => {
  // Previously started attempts can only preserve the layout currently
  // available to them; never bolt a newer published revision onto that old layout.
  let revision = null;
  if (!legacy) {
    try {
      revision = await resolveAttemptStartRevision(
        client,
        session.test_id,
        userId,
      );
    } catch (error) {
      if (error instanceof AttemptRevisionUnavailable) {
        throw liveError(
          "The live test revision is unavailable",
          "LIVE_REVISION_UNAVAILABLE",
        );
      }
      throw error;
    }
  }
  const testConfig = revision?.snapshot?.test ?? session;
  const jsonContent =
    (testConfig.content_source ?? testConfig.contentSource) === "json-file";
  // A legacy, already-started live attempt may have index-addressed answers
  // in the old delivery order. Only a new attempt can use canonical placement
  // order without changing which question an old answer refers to.
  const questions =
    jsonContent && !revision?.snapshot?.placements?.length
      ? await fetchTestQuestions(
          { ...testConfig, id: session.test_id, _id: session.test_id },
          client,
          { revision },
        )
      : revision
        ? extractQuestionsFromRevisionSnapshot(revision)
        : legacy
          ? await getLegacyLiveQuestions(client, session.test_id)
          : await fetchQuestionsByTestId(session.test_id, client);

  if (!questions.length) {
    throw liveError(
      "No questions are available for this live test",
      "LIVE_QUESTIONS_UNAVAILABLE",
    );
  }
  const duration = Number(testConfig.duration ?? session.duration ?? 0);
  const blueprint = {
    duration,
    endTime: session.end_time ?? null,
    totalMarks: Number(testConfig.total_marks ?? testConfig.totalMarks ?? 0),
  };
  const deadline = getDeadline(session, {
    ...attempt,
    metadata: { liveBlueprint: blueprint },
  });
  const marksPerQuestion =
    Number(testConfig.marks_per_question ?? testConfig.marksPerQuestion) || 2;
  const negativeMarking = resolveLiveNegativeMarking(testConfig);
  const prepared = questions.map((q, index) => {
    const { positive, negative } = resolveQuestionMarks(q, {
      marksPerQuestion,
      negativeMarking,
    });
    return {
      ...q,
      passage: q.passage ?? q.passage_content ?? null,
      passageHi: q.passageHi ?? q.passage_hi ?? q.passage_content_hi ?? null,
      questionNumber: q.questionNumber || q.question_number || index + 1,
      orderIndex: index,
      marks: positive,
      negativeMarks: negative,
      negative_marks: negative,
    };
  });
  const snapshotMeta = await persistAttemptSnapshot(
    client,
    attempt.id,
    prepared,
    testConfig,
    revision,
  );
  const pinnedMeta = {
    ...snapshotMeta,
    liveSessionId: session.id,
    liveBlueprint: blueprint,
  };
  await client.query(
    `UPDATE attempts
     SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
         test_revision_id = $3, expires_at = $4, duration = $5
     WHERE id = $1`,
    [
      attempt.id,
      JSON.stringify(pinnedMeta),
      revision?.id ?? null,
      deadline,
      duration,
    ],
  );
  return {
    ...attempt,
    expires_at: deadline,
    metadata: { ...getAttemptMeta(attempt), ...pinnedMeta },
  };
};

const getAttemptQuestions = async (client, session, attempt) =>
  getLiveBlueprint(attempt)
    ? fetchPinnedAttemptQuestions(
        { ...attempt, metadata: getAttemptMeta(attempt) },
        client,
      )
    : getLegacyLiveQuestions(client, session.test_id);

const guardPinnedAttemptIdentity = (attempt, requestedId) => {
  // Keep old tabs compatible while preventing a newly loaded tab from
  // writing or submitting a replacement attempt.
  if (requestedId != null && String(requestedId) !== String(attempt.id)) {
    throw liveError(
      "This live attempt has changed; reload the test",
      "ATTEMPT_CHANGED",
    );
  }
};

const persistedAnswers = (attempt, questions) =>
  normalizeLiveAnswers(
    attempt.id,
    questions,
    parseJsonSafe(attempt.answers, {}),
    {
      legacy: true,
      ignoreInvalid: true,
    },
  );

// During a rolling deployment, old bundles expect index keys and MCQ labels.
const legacyPlayerAnswers = (attemptId, questions, canonical) =>
  Object.fromEntries(
    questions.flatMap((question, index) => {
      const answer = canonical.get(attemptQuestionId(attemptId, index));
      if (answer == null) return [];
      const optionIds = getQuestionOptionIds(question);
      if (Array.isArray(answer))
        return [[index, answer.map((id) => optionIds.indexOf(id))]];
      const position = optionIds.indexOf(answer);
      if (position === -1) return [[index, answer]];
      const option = getQuestionOptions(question)[position];
      const label =
        option && typeof option === "object"
          ? (option.text ?? option.en ?? option.label ?? option.value ?? "")
          : String(option);
      return [[index, label]];
    }),
  );

const liveMockService = {
  /**
   * Create a live mock test session.
   */
  async createSession(data) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const result = await client.query(
        `INSERT INTO live_tests (
          test_id, start_time, end_time, result_time,
          is_active, registration_open, max_participants,
          chat_enabled, is_all_india_mock, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4,
          true, $5, $6,
          $7, $8, NOW(), NOW()
        ) RETURNING *`,
        [
          data.testId,
          data.startTime,
          data.endTime,
          data.resultTime || null,
          data.registrationOpen !== false,
          data.maxParticipants || 10000,
          data.chatEnabled !== false,
          data.isAllIndiaMock || false,
        ],
      );

      return result.rows[0];
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get upcoming live tests.
   */
  /**
   * Get upcoming and ongoing live tests.
   */
  async getUpcoming(limit = 20) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const result = await client.query(
        `
        SELECT lt.*, t.title, t.total_questions, t.duration, t.is_coming_soon AS test_is_coming_soon, t.status AS test_status, t.is_active AS test_is_active,
               ts.title as series_name,
               CASE 
                 WHEN lt.start_time <= NOW() AND (lt.end_time IS NULL OR lt.end_time >= NOW()) THEN 'live'
                 WHEN lt.start_time > NOW() THEN 'upcoming'
                 ELSE 'ended'
               END as live_status
        FROM live_tests lt
        JOIN tests t ON t.id = lt.test_id
        LEFT JOIN test_series ts ON ts.id = t.series_id
        WHERE lt.is_active = true
          AND NOT COALESCE(lt.is_deleted, false)
          AND NOT COALESCE(t.is_deleted, false)
          AND t.is_active IS NOT FALSE AND LOWER(COALESCE(t.status,'published')) IN ('published','active','scheduled','live')
          AND (COALESCE(t.is_coming_soon,false) OR lt.end_time IS NULL OR lt.end_time >= NOW() - INTERVAL '2 hours')
        ORDER BY 
          CASE WHEN lt.start_time <= NOW() AND (lt.end_time IS NULL OR lt.end_time >= NOW()) THEN 0 ELSE 1 END,
          lt.start_time ASC
        LIMIT $1
      `,
        [limit],
      );

      return result.rows.map(withoutLiveSessionSecrets);
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get active live test.
   */
  async getActive() {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const result = await client.query(`
        SELECT lt.*, t.title, t.total_questions, t.duration
        FROM live_tests lt
        JOIN tests t ON t.id = lt.test_id
        WHERE lt.is_active = true
          AND NOT COALESCE(lt.is_deleted, false)
          AND NOT COALESCE(t.is_deleted, false)
          AND t.is_active IS NOT FALSE AND NOT COALESCE(t.is_coming_soon,false)
        AND LOWER(COALESCE(t.status,'published')) IN ('published','active','scheduled','live')
        AND lt.start_time <= NOW()
          AND (lt.end_time IS NULL OR lt.end_time > NOW())
        ORDER BY lt.start_time DESC
        LIMIT 1
      `);

      return result.rows[0] ? withoutLiveSessionSecrets(result.rows[0]) : null;
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get live test details.
   */
  async getById(id, db = null) {
    if (!db) return withLiveClient((client) => this.getById(id, client));
    const cleanId = String(id || "").trim();
    const rawUuid = cleanId.startsWith("tst_") ? cleanId.slice(4) : cleanId;
    const numericId = /^\d+$/.test(cleanId) ? Number(cleanId) : 0;
    const internalId =
      Number.isInteger(numericId) && numericId > 0 && numericId <= 2147483647
        ? numericId
        : null;

    const result = await db.query(
      `SELECT lt.*, t.id AS test_id, t.title, t.total_questions,
              COALESCE((to_jsonb(lt)->>'duration_minutes')::integer, t.duration) AS duration,
              t.instructions, t.public_id AS test_public_id, t.slug,
              t.is_coming_soon AS test_is_coming_soon, t.status AS test_status,
              t.is_active AS test_is_active,
              to_jsonb(t)->>'marks_per_question' AS marks_per_question,
              t.negative_marking, t.total_marks,
              t.content_source, t.start_time AS test_start_time,
              t.end_time AS test_end_time, t.scheduled_at AS test_scheduled_at,
              ts.title AS series_name
       FROM live_tests lt
       JOIN tests t ON t.id = lt.test_id
       LEFT JOIN test_series ts ON ts.id = t.series_id
       WHERE NOT COALESCE(lt.is_deleted, false) AND NOT COALESCE(t.is_deleted, false)
         AND (t.public_id = $1 OR t.public_id = $2 OR t.slug = $1
           OR t.public_id_uuid::text = $2 OR lt.public_id::text = $1
           OR t.id = $3::int OR lt.id = $3::int)
       ORDER BY CASE WHEN lt.id = $3 THEN 0 ELSE 1 END,
                lt.is_active DESC NULLS LAST, lt.id DESC
       LIMIT 1`,
      [cleanId, rawUuid, internalId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      ...withoutLiveSessionSecrets(row),
      public_id: row.test_public_id ?? row.public_id,
      start_time:
        row.start_time ?? row.test_start_time ?? row.test_scheduled_at,
      end_time: row.end_time ?? row.test_end_time,
      max_participants: row.max_participants ?? 50000,
    };
  },

  /** Register under a session lock so capacity and duplicate checks are serialized. */
  async register(userId, liveTestId) {
    return withLiveClient(
      async (client) => {
        const resolved = await this.getById(liveTestId, client);
        if (!resolved)
          throw liveError("Live test not found", "LIVE_TEST_NOT_FOUND", 404);
        const session = await lockLiveSession(client, resolved, this);
        if (!session)
          throw liveError("Live test not found", "LIVE_TEST_NOT_FOUND", 404);
        assertSessionOpen(session, new Date(), { registration: true });
        const existing = await findAttempt(client, userId, session);
        if (existing)
          return { action: "already_registered", attemptId: existing.id };
        await ensureRegistrationSpace(client, session);
        const attempt = await insertAttempt(client, userId, session, false);
        return { action: "registered", attemptId: attempt.id };
      },
      { transaction: true },
    );
  },

  /** Resolve, create/start, and pin question order and content in one transaction. */
  async startAttempt(userId, liveTestId, { answerProtocol } = {}) {
    return withLiveClient(
      async (client) => {
        let session = await this.getById(liveTestId, client);
        if (!session)
          throw liveError("Live test not found", "LIVE_TEST_NOT_FOUND", 404);
        let attempt = await findAttempt(client, userId, session);
        if (!attempt) {
          // Auto-registration and explicit registration hold the same session lock.
          session = await lockLiveSession(client, session, this);
          if (!session)
            throw liveError("Live test not found", "LIVE_TEST_NOT_FOUND", 404);
          attempt = await findAttempt(client, userId, session);
        }
        const now = new Date();
        if (attempt && isAttemptClosed(attempt)) {
          throw liveError(
            "Live test attempt is already completed",
            "ATTEMPT_ALREADY_COMPLETED",
          );
        }
        assertSessionOpen(session, now);
        if (session.start_time && new Date(session.start_time) > now) {
          throw liveError(
            "Live test has not started yet",
            "LIVE_TEST_NOT_STARTED",
            400,
          );
        }

        const wasStarted =
          attempt &&
          normalizeAttemptStatus(attempt) !== "not_started" &&
          attempt.started_at;
        if (!attempt) {
          await ensureRegistrationSpace(client, session);
          attempt = await insertAttempt(client, userId, session, true);
        } else if (!wasStarted) {
          attempt = (
            await client.query(
              `UPDATE attempts SET status = 'in_progress', started_at = timezone('UTC', clock_timestamp()),
             start_time = timezone('UTC', clock_timestamp()), updated_at = NOW() WHERE id = $1
             RETURNING *, started_at AT TIME ZONE 'UTC' AS live_started_at`,
              [attempt.id],
            )
          ).rows[0];
        }
        const currentDeadline = wasStarted
          ? getDeadline(session, attempt)
          : null;
        if (currentDeadline && currentDeadline <= now) {
          throw liveError(
            "Live test attempt deadline has passed",
            "ATTEMPT_DEADLINE_PASSED",
          );
        }
        if (!getLiveBlueprint(attempt)) {
          attempt = await freezeQuestions(client, userId, session, attempt, {
            legacy: Boolean(wasStarted),
          });
        }
        const deadlineAt = getDeadline(session, attempt);
        if (deadlineAt && deadlineAt <= new Date()) {
          throw liveError(
            "Live test attempt deadline has passed",
            "ATTEMPT_DEADLINE_PASSED",
          );
        }

        const questions = await getAttemptQuestions(client, session, attempt);
        const serverTime = new Date();
        const canonicalAnswers = persistedAnswers(attempt, questions);
        const answers =
          answerProtocol === 2
            ? Object.fromEntries(canonicalAnswers)
            : legacyPlayerAnswers(attempt.id, questions, canonicalAnswers);
        return {
          attemptId: attempt.id,
          questions: questions.map((question, index) => ({
            ...serializeLiveQuestion(question, index),
            attemptQuestionId: attemptQuestionId(attempt.id, index),
          })),
          answers,
          answerVersions: record(getAttemptMeta(attempt).liveAnswerVersions),
          duration: getLiveBlueprint(attempt).duration,
          startTime: session.start_time,
          endTime: getLiveBlueprint(attempt).endTime,
          startedAt: getAttemptStartedAt(attempt).toISOString(),
          deadlineAt: deadlineAt?.toISOString() ?? null,
          serverTime: serverTime.toISOString(),
          remainingSeconds: deadlineAt
            ? Math.max(
                0,
                Math.ceil((deadlineAt.getTime() - serverTime.getTime()) / 1000),
              )
            : null,
        };
      },
      { transaction: true },
    );
  },

  /** Row lock serializes answer mutations with other saves and final grading. */
  async saveAnswer(userId, liveTestId, data) {
    return withLiveClient(
      async (client) => {
        const session = await this.getById(liveTestId, client);
        if (!session)
          throw liveError("Live test not found", "LIVE_TEST_NOT_FOUND", 404);
        const attempt = await findAttempt(client, userId, session);
        if (!attempt)
          throw liveError("No active attempt found", "NO_ACTIVE_ATTEMPT", 404);
        guardPinnedAttemptIdentity(attempt, data.attemptId);
        if (normalizeAttemptStatus(attempt) === "not_started") {
          throw liveError(
            "Live test has not been started",
            "ATTEMPT_NOT_STARTED",
          );
        }
        if (isAttemptClosed(attempt)) {
          throw liveError(
            "Live test attempt is already completed",
            "ATTEMPT_ALREADY_COMPLETED",
          );
        }
        const deadline = getDeadline(session, attempt);
        if (deadline && deadline <= new Date()) {
          throw liveError("Live test deadline has passed", "DEADLINE_PASSED");
        }

        const versions = answerVersionMap(
          getAttemptMeta(attempt).liveAnswerVersions,
        );
        const answers = new Map();
        const changedVersions = new Map();
        if (data.attemptQuestionId != null) {
          const position = answerPosition(attempt.id, data.attemptQuestionId);
          if (
            !isAnswerVersion(data.sequence) ||
            data.attemptId == null ||
            position < 0
          ) {
            throw liveError(
              "Invalid attempt answer identity or version",
              "INVALID_ATTEMPT_ANSWER",
              400,
            );
          }
          const { rows } = await client.query(
            `SELECT order_index, question_type, options, metadata->'optionIds' AS option_ids
           FROM attempt_question_snapshots WHERE attempt_id = $1 AND order_index = $2`,
            [attempt.id, position],
          );
          const snapshot = rows[0];
          if (!snapshot) {
            throw liveError(
              "An answer does not match this attempt question",
              "INVALID_ATTEMPT_ANSWER",
              400,
            );
          }

          // The request may only select a snapshot; it never supplies a write key.
          const key = attemptQuestionId(attempt.id, snapshot.order_index);
          if (Number(versions.get(key) ?? 0) >= data.sequence) {
            return {
              success: true,
              stale: true,
              message: "Newer answer already saved",
            };
          }
          const value = getAnswer(data);
          const normalized =
            value !== undefined
              ? normalizeLiveAnswer(snapshot, value)
              : undefined;
          if (normalized === undefined) {
            throw liveError(
              "An answer does not match this attempt question",
              "INVALID_ATTEMPT_ANSWER",
              400,
            );
          }
          answers.set(key, normalized);
          changedVersions.set(key, data.sequence);
        } else {
          // Rolling deployment compatibility: old players have no placement
          // ids or sequence. They may not overwrite a versioned answer.
          const questions = await getAttemptQuestions(client, session, attempt);
          const normalized = normalizeLiveAnswers(
            attempt.id,
            questions,
            data.answers ?? [data],
            { legacy: true },
          );
          // Canonicalize previously persisted legacy keys once before merging.
          for (const [placement, answer] of persistedAnswers(
            attempt,
            questions,
          )) {
            answers.set(placement, answer);
          }
          for (const [index] of questions.entries()) {
            const placement = attemptQuestionId(attempt.id, index);
            if (normalized.has(placement) && versions.get(placement) == null) {
              answers.set(placement, normalized.get(placement));
            }
          }
        }
        await client.query(
          `UPDATE attempts SET answers = COALESCE(
            CASE WHEN jsonb_typeof(answers) = 'object' THEN answers END, '{}'::jsonb
          ) || $1::jsonb,
          metadata = COALESCE(metadata, '{}'::jsonb) ||
            jsonb_build_object('liveAnswerVersions', COALESCE(metadata->'liveAnswerVersions', '{}'::jsonb) || $3::jsonb),
          last_activity = NOW(), updated_at = NOW() WHERE id = $2`,
          [
            JSON.stringify(Object.fromEntries(answers)),
            attempt.id,
            JSON.stringify(Object.fromEntries(changedVersions)),
          ],
        );
        return { success: true, message: "Answer saved" };
      },
      { transaction: true },
    );
  },

  /**
   * Get live leaderboard.
   */
  async getLeaderboard(liveTestId) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const session = await this.getById(liveTestId, pool);
    if (!session) return [];
    const targetTestId = session.test_id;

    const result = await pool.query(
      `
      WITH best_attempts AS (
        SELECT DISTINCT ON (a.user_id)
          a.user_id,
          u.name as user_name,
          u.avatar_url,
          a.score,
          a.total_marks,
          a.correct,
          a.wrong,
          a.time_spent
        FROM attempts a
        JOIN users u ON u.id = a.user_id
        WHERE a.test_id = $1
          AND a.metadata->>'liveSessionId' = $2::text
          AND a.is_active = true
          AND COALESCE(a.is_deleted, false) = false
          AND COALESCE(u.is_deleted, false) = false
          AND (a.is_completed = true OR LOWER(COALESCE(a.status, '')) IN ('completed', 'submitted'))
          AND LOWER(COALESCE(a.status, '')) NOT IN ('abandoned', 'expired', 'revoked')
          AND a.score IS NOT NULL
          AND COALESCE(to_jsonb(u)->'privacy'->>'showOnLeaderboard', 'true') <> 'false'
        ORDER BY a.user_id, a.score DESC, COALESCE(a.time_spent, 1e18) ASC, a.id ASC
      )
      SELECT
        ba.user_id,
        ba.user_name,
        ba.avatar_url,
        ba.score,
        ba.total_marks,
        CASE WHEN ba.total_marks > 0
          THEN ROUND(ba.score / ba.total_marks * 100, 2)
          ELSE 0
        END as percentage,
        ba.correct,
        ba.wrong,
        ba.time_spent,
        RANK() OVER (ORDER BY ba.score DESC, COALESCE(ba.time_spent, 1e18) ASC) as rank,
        CASE
          WHEN COUNT(*) OVER () < 2 THEN NULL
          ELSE ROUND(
            (
              (
                (SELECT COUNT(*) FROM best_attempts b2 WHERE b2.score < ba.score)
                + 0.5 * (SELECT COUNT(*) FROM best_attempts b3 WHERE b3.score = ba.score)
              ) / COUNT(*) OVER ()::numeric
            ) * 100,
            2
          )
        END as percentile
      FROM best_attempts ba
      ORDER BY ba.score DESC, COALESCE(ba.time_spent, 1e18) ASC
      LIMIT 100
    `,
      [targetTestId, session.id],
    );

    return result.rows;
  },

  /**
   * Submit live test attempt.
   */
  async submitAttempt(
    userId,
    liveTestId,
    answers = {},
    { attemptId, answerVersions } = {},
  ) {
    let completedSessionId;
    const result = await withLiveClient(
      async (client) => {
        const session = await this.getById(liveTestId, client);
        if (!session)
          throw liveError("Live test not found", "LIVE_TEST_NOT_FOUND", 404);
        let attempt = await findAttempt(client, userId, session);
        if (!attempt)
          throw liveError("No active attempt found", "NO_ACTIVE_ATTEMPT", 404);
        guardPinnedAttemptIdentity(attempt, attemptId);
        if (normalizeAttemptStatus(attempt) === "not_started") {
          throw liveError(
            "Live test has not been started",
            "ATTEMPT_NOT_STARTED",
          );
        }
        if (isAttemptClosed(attempt)) {
          return {
            attemptId: attempt.id,
            score: Number(attempt.score || 0),
            correct: Number(attempt.correct || 0),
            wrong: Number(attempt.wrong || 0),
            skipped: Number(attempt.unattempted || 0),
            totalMarks: Number(attempt.total_marks || 0),
            alreadySubmitted: true,
          };
        }

        const now = new Date();
        if (!getLiveBlueprint(attempt)) {
          attempt = await freezeQuestions(client, userId, session, attempt, {
            legacy: true,
          });
        }
        const attemptStart = getAttemptStartedAt(attempt);
        const deadline = getDeadline(session, attempt);
        const late = deadline && now >= deadline;
        const questions = await getAttemptQuestions(client, session, attempt);
        const effectiveAnswers = persistedAnswers(attempt, questions);
        const savedVersions = answerVersionMap(
          getAttemptMeta(attempt).liveAnswerVersions,
        );
        if (!late) {
          const versioned = attemptId != null;
          const submittedVersions = answerVersionMap(answerVersions);
          const normalized = normalizeLiveAnswers(
            attempt.id,
            questions,
            answers,
            { legacy: !versioned },
          );
          for (const [index] of questions.entries()) {
            const key = attemptQuestionId(attempt.id, index);
            if (!normalized.has(key)) continue;
            const answer = normalized.get(key);
            const sequence = submittedVersions.get(key);
            const storedSequence = Number(savedVersions.get(key) ?? 0);
            if (
              versioned &&
              !isAnswerVersion(sequence) &&
              JSON.stringify(effectiveAnswers.get(key)) !==
                JSON.stringify(answer)
            ) {
              throw liveError(
                "A changed answer is missing its version",
                "INVALID_ATTEMPT_ANSWER",
                400,
              );
            }
            if (
              (versioned &&
                isAnswerVersion(sequence) &&
                sequence > storedSequence) ||
              (!versioned && !storedSequence)
            ) {
              effectiveAnswers.set(key, answer);
            }
          }
        }

        let score = 0;
        let correct = 0;
        let wrong = 0;
        let skipped = 0;
        let calculatedTotalMarks = 0;
        const questionResults = questions.map((question, index) => {
          const key = attemptQuestionId(attempt.id, index);
          const answer = effectiveAnswers.get(key) ?? null;
          const scored = scoreLiveResponse(question, answer);
          score += scored.delta;
          correct += scored.correct;
          wrong += scored.wrong;
          skipped += scored.unattempted;
          calculatedTotalMarks += resolveQuestionMarks(question).positive;
          return {
            attemptQuestionId: key,
            userAnswer: answer,
            answered: !scored.unattempted,
            isCorrect: scored.isCorrect,
            marksObtained: scored.delta,
          };
        });
        const scoreRounded = Number(score.toFixed(2));
        const totalMarks =
          getLiveBlueprint(attempt).totalMarks || calculatedTotalMarks;
        const timeSpent = attemptStart
          ? Math.max(
              0,
              Math.round(
                (Math.min(now.getTime(), deadline?.getTime() ?? Infinity) -
                  attemptStart.getTime()) /
                  1000,
              ),
            )
          : null;

        await client.query(
          `UPDATE attempts SET status = 'completed', is_completed = true,
          score = $1, total_marks = $2, correct = $3, wrong = $4,
          unattempted = $5, attempted = $3::integer + $4::integer, incorrect = $4, skipped = $5,
          time_spent = $7, submitted_at = NOW(), updated_at = NOW(),
          answers = $8::jsonb, question_results = $9::jsonb,
          total_questions = $10
         WHERE id = $6`,
          [
            scoreRounded,
            totalMarks,
            correct,
            wrong,
            skipped,
            attempt.id,
            timeSpent,
            JSON.stringify(Object.fromEntries(effectiveAnswers)),
            JSON.stringify(questionResults),
            questions.length,
          ],
        );

        completedSessionId = session.id;
        return {
          attemptId: attempt.id,
          score: scoreRounded,
          correct,
          wrong,
          skipped,
          totalMarks,
        };
      },
      { transaction: true },
    );
    // A rollback or idempotent retry must never announce fresh standings.
    if (completedSessionId) {
      void import("../../infrastructure/websocket/websocketManager.js")
        .then(({ broadcastToRoom }) =>
          broadcastToRoom(
            `live-leaderboard:${completedSessionId}`,
            "live-leaderboard:changed",
            { testId: completedSessionId },
          ),
        )
        .catch(() => {});
    }
    return result;
  },

  /**
   * Get live test results.
   */
  async getResults(userId, liveTestId) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const session = await this.getById(liveTestId, client);
      if (!session) return null;
      const targetTestId = session.test_id;

      // Rank and participant totals must be computed over EVERY completed
      // attempt of the test. A window function over this user-filtered result
      // set always produced rank 1 and total_participants 1.
      const result = await client.query(
        `
        WITH cohort AS (
          SELECT DISTINCT ON (attempts.user_id)
            attempts.id,
            attempts.test_id,
            attempts.score,
            attempts.time_spent
          FROM attempts
          WHERE attempts.test_id = $2
            AND attempts.metadata->>'liveSessionId' = $3::text
            AND attempts.is_active = true
            AND attempts.is_deleted IS NOT TRUE
            AND (attempts.is_completed = true OR LOWER(COALESCE(attempts.status, '')) IN ('completed', 'submitted'))
            AND LOWER(COALESCE(attempts.status, '')) NOT IN ('abandoned', 'expired', 'revoked')
            AND attempts.score IS NOT NULL
          ORDER BY attempts.user_id, attempts.score DESC, COALESCE(attempts.time_spent, 1e18) ASC, attempts.id ASC
        )
        SELECT
          a.*,
          t.title as test_title,
          COALESCE(NULLIF(a.total_questions, 0), t.total_questions) AS total_questions,
          $4::timestamptz AS result_time,
          (
            SELECT COUNT(*) + 1
            FROM cohort a2
            WHERE a2.test_id = a.test_id
              AND (
                a2.score > a.score
                OR (
                  a2.score = a.score
                  AND COALESCE(a2.time_spent, 1e18) < COALESCE(a.time_spent, 1e18)
                )
              )
          )::int as rank,
          (
            SELECT COUNT(*)
            FROM cohort a3
            WHERE a3.test_id = a.test_id
          )::int as total_participants,
          (
            SELECT ROUND(AVG(score)::numeric, 2)
            FROM cohort a4
            WHERE a4.test_id = a.test_id
          ) as average_score,
          (
            SELECT MAX(score)
            FROM cohort a5
            WHERE a5.test_id = a.test_id
          ) as highest_score,
          (
            SELECT CASE
              WHEN COUNT(*) < 2 THEN NULL
              ELSE ROUND(
                (
                  (
                    COUNT(*) FILTER (WHERE a6.score < a.score)
                    + 0.5 * COUNT(*) FILTER (WHERE a6.score = a.score)
                  ) / COUNT(*)::numeric
                ) * 100,
                2
              )
            END
            FROM cohort a6
            WHERE a6.test_id = a.test_id
          ) as percentile
        FROM attempts a
        JOIN tests t ON t.id = a.test_id
        WHERE a.user_id = $1 AND a.test_id = $2
          AND a.metadata->>'liveSessionId' = $3::text
          AND a.is_active = true
          AND a.is_deleted IS NOT TRUE
          AND (a.is_completed = true OR LOWER(COALESCE(a.status, '')) IN ('completed', 'submitted'))
          AND LOWER(COALESCE(a.status, '')) NOT IN ('abandoned', 'expired', 'revoked')
          AND a.score IS NOT NULL
        ORDER BY a.score DESC, COALESCE(a.time_spent, 1e18) ASC, a.id ASC
        LIMIT 1
      `,
        [userId, targetTestId, session.id, session.result_time ?? null],
      );

      const row = result.rows[0];
      if (!row) return null;

      const resultTime = row.result_time ? new Date(row.result_time) : null;
      const endTime = session.end_time ? new Date(session.end_time) : null;
      const resultReleased = Boolean(
        endTime &&
        endTime <= new Date() &&
        (!resultTime || resultTime <= new Date()),
      );

      // Rows without a snapshot predate the fix. They can only offer a
      // best-effort legacy review without changing existing awarded scores.
      let questions = [];
      if (resultReleased) {
        const rows = await getAttemptQuestions(client, session, row);
        const answers = persistedAnswers(row, rows);
        const historical = parseJsonSafe(row.question_results, []);
        questions = rows.map((question, index) => {
          const key = attemptQuestionId(row.id, index);
          const savedGrade =
            Array.isArray(historical) &&
            historical[index]?.attemptQuestionId === key
              ? historical[index]
              : null;
          const userAnswer = savedGrade
            ? savedGrade.userAnswer
            : (answers.get(key) ?? null);
          const scored = savedGrade ?? scoreLiveResponse(question, userAnswer);
          return {
            ...serializeLiveQuestion(question, index, {
              stripSolutions: false,
            }),
            attemptQuestionId: key,
            userAnswer,
            answered: savedGrade ? savedGrade.answered : !scored.unattempted,
            isCorrect: scored.isCorrect,
          };
        });
      }

      const attempted = Number(
        row.attempted ?? Number(row.correct || 0) + Number(row.wrong || 0),
      );
      const timeSpent = Math.round(Number(row.time_spent || 0));
      const sectionScores = (() => {
        try {
          return typeof row.section_scores === "string"
            ? JSON.parse(row.section_scores)
            : row.section_scores || null;
        } catch {
          return null;
        }
      })();
      const subjectPerformance = Array.isArray(sectionScores)
        ? sectionScores.map((s) => ({
            name: s.name || s.section || s.subject || "Section",
            score: Number(s.score || 0),
            maxScore: Number(s.maxScore ?? s.total ?? s.totalMarks ?? 0),
          }))
        : [];

      // Never ship the answer key or the user's raw answer map before the
      // result is authorized for release.
      const {
        answers: _rawAnswers,
        solutions: _rawSolutions,
        question_results: _rawQuestionResults,
        metadata: _rawMetadata,
        ...safeRow
      } = row;

      // Keep the raw snake_case fields (backward compatibility) and expose the
      // camelCase contract LiveTestResults/LiveTestReview actually render.
      return {
        ...safeRow,
        ...(resultReleased
          ? {
              answers: row.answers,
              solutions: row.solutions,
              question_results: row.question_results,
            }
          : {}),
        id: row.id,
        attemptId: row.id,
        testId: row.test_id,
        testTitle: row.test_title,
        score: Number(row.score || 0),
        totalMarks: Number(row.total_marks || 0),
        totalQuestions: Number(row.total_questions || questions.length || 0),
        correct: Number(row.correct || 0),
        incorrect: Number(row.wrong || 0),
        wrong: Number(row.wrong || 0),
        skipped: Number(row.unattempted || 0),
        percentile:
          row.percentile === null ||
          row.percentile === undefined ||
          Number(row.total_participants || 0) < 2 ||
          !Number.isFinite(Number(row.percentile))
            ? null
            : Number(row.percentile),
        rank: Number(row.rank || 0),
        air: Number(row.rank || 0),
        totalParticipants: Number(row.total_participants || 0),
        averageScore: Number(row.average_score || 0),
        highestScore: Number(row.highest_score || 0),
        timeSpent,
        avgTime: attempted > 0 ? Math.round(timeSpent / attempted) : 0,
        partial: 0,
        subjectPerformance,
        resultReleased,
        reviewUsesLegacyQuestions: resultReleased && !getLiveBlueprint(row),
        questions,
      };
    } finally {
      if (client) client.release();
    }
  },
};

/**
 * Public leaderboard payload guard: keep the rank/score/percentage fields
 * useful, but never publish another learner's internal id, avatar or full
 * name. The caller's own row keeps its identity (and id) so the UI can
 * highlight it; for everyone else the row is reduced to an alias.
 */
export const anonymizeLiveLeaderboardRows = (
  rows = [],
  currentUserId = null,
) => {
  const current =
    currentUserId === null || currentUserId === undefined
      ? null
      : String(currentUserId);

  return (rows || []).map((entry) => {
    const isCurrentUser = Boolean(current && String(entry.user_id) === current);
    const safeEntry = { ...entry };
    delete safeEntry.avatar_url;

    if (isCurrentUser) {
      return { ...safeEntry, is_current_user: true };
    }

    delete safeEntry.user_id;
    return {
      ...safeEntry,
      user_name: `Learner #${entry.rank}`,
      is_current_user: false,
    };
  });
};

export default liveMockService;
