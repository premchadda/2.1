import { resolveImportedSubject } from "../../shared/utils/curriculum-subjects.js";
import { getReviewSpeedGuidance } from "../../shared/utils/reviewSpeedGuidance.js";
import { createHash } from "node:crypto";
import { applyIdentityGucs } from "../../../config/database-replicas.js";
import {
  pool,
  execSavepoint,
} from "../../infrastructure/database/postgres-helpers.js";
import {
  planFileTimingSections,
  insertFileTimingSections,
} from "../../modules/tests/fileSectionTiming.js";
import { saveVersionedTestContent } from "./testContentStorage.js";
import { loadImportQuestionMedia } from "./portableQuestionMedia.js";
import { getTestCategoryScopeError } from "../../modules/tests/categoryScope.js";
import { registerOfficialQuestionIdentities } from "../../modules/questions/officialQuestionIdentity.js";
import {
  getQuestionResponseType,
  getQuestionType,
  isMultipleChoiceKey,
  normalizeBooleanResponse,
} from "../../shared/utils/scoreAttempt.js";
import {
  getQuestionCorrectOptionIds,
  isUuidOptionId,
  reconcileQuestionOptionIds,
} from "../../modules/questions/questionOptionIdentity.js";
import {
  isSectionalTiming,
  normalizeTimingPolicy,
} from "../../shared/utils/timingPolicy.js";
import logger from "../../infrastructure/logger/logger.js";

/**
 * Stable option identities for an imported question. Valid identities
 * supplied by the file are preserved; otherwise UUIDs are generated so the
 * imported question gets the same identity treatment as admin-authored ones.
 */
export const buildImportedQuestionIdentity = (
  q,
  sourceConfig,
  correctOption,
) => {
  const { options, optionsHi } = getImportQuestionContent(q);
  const suppliedIds = q.optionIds ?? q.option_ids;
  const displayedLength = options.length
    ? options.length
    : Array.isArray(optionsHi)
      ? optionsHi.length
      : 0;
  const submitted =
    Array.isArray(suppliedIds) &&
    suppliedIds.length === displayedLength &&
    displayedLength > 0 &&
    suppliedIds.every(isUuidOptionId) &&
    new Set(suppliedIds.map((id) => id.toLowerCase())).size ===
      suppliedIds.length
      ? suppliedIds
      : null;
  const optionIds =
    submitted ??
    reconcileQuestionOptionIds(
      {},
      { options, optionsHi, correctOption, sourceConfig },
      undefined,
    ).ids;
  const correctOptionIds = getQuestionCorrectOptionIds({
    options,
    optionsHi,
    correctOption,
    sourceConfig,
    optionIds,
  });
  return { optionIds, correctOptionIds };
};

// ─── Slug → ID resolution helpers (with upsert) ─────────────────────────────

// Table-specific: which column(s) to search for existing rows, and display name column
const TABLE_CONFIG = {
  exam_categories: {
    findCols: ["category_id", "slug", "label"],
    nameCol: "label",
    extraCols: ["is_active"],
  },
  exams: {
    findCols: ["slug", "title"],
    nameCol: "title",
    extraCols: ["is_active"],
  },
  stages: {
    findCols: ["slug", "name"],
    nameCol: "name",
    extraCols: ["is_active"],
  },
  test_categories: {
    findCols: ["slug", "name"],
    nameCol: "name",
    extraCols: ["is_active"],
  },
  test_series: {
    findCols: ["slug", "title"],
    nameCol: "title",
    extraCols: ["is_active"],
  },
  subjects: {
    findCols: ["slug", "name"],
    nameCol: "name",
    extraCols: ["is_active"],
  },
  chapters: {
    findCols: ["slug", "title"],
    nameCol: "title",
    extraCols: ["is_active"],
  },
  topics: {
    findCols: ["slug", "name"],
    nameCol: "name",
    extraCols: ["is_active"],
  },
  subtopics: {
    findCols: ["slug", "name"],
    nameCol: "name",
    extraCols: ["is_active"],
  },
};

const MAX_SLUG_CACHE = 5000;
const MAX_COLUMN_CACHE = 200;
const MAX_CATEGORY_PATH_CACHE = 1000;

function setBoundedCache(map, key, value, maxSize, onEvict) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
    if (onEvict) onEvict(oldestKey);
  }
  map.set(key, value);
}

const slugCache = new Map();

/**
 * Normalizes question correct answer across various schemas:
 * 1-indexed numbers (1..N), 0-indexed numbers, stringified digits ("1"),
 * letter options ("A", "B", "C", "D"), and alternate keys (answer, correctOption, correct_option_id).
 */
const getRawImportAnswer = (q) =>
  q.correctAnswer ??
  q.correct_answer ??
  q.correctOption ??
  q.correct_option ??
  q.correct_option_id ??
  q.correctOptionId ??
  q.answer ??
  null;

export const parseCorrectOption = (q, options = [], fallback = 0) => {
  const raw = getRawImportAnswer(q);
  if (raw === null || raw === "") return fallback;
  if (raw === 0 || raw === "0") return 0;

  // If already 0-indexed via correct_option_id
  if (typeof q.correct_option_id === "number" && q.correct_option_id >= 0) {
    return q.correct_option_id;
  }

  const str = String(raw).trim().toUpperCase();
  const letterMap = {
    A: 0,
    B: 1,
    C: 2,
    D: 3,
    E: 4,
    F: 5,
    OPTION1: 0,
    OPTION2: 1,
    OPTION3: 2,
    OPTION4: 3,
  };
  if (letterMap[str] !== undefined) return letterMap[str];

  const num = Number(str);
  if (Number.isFinite(num)) {
    if (options && options.length > 0) {
      if (num >= 1 && num <= options.length) return num - 1;
      if (num >= 0 && num < options.length) return num;
    }
    if (q.correctAnswer !== undefined && num >= 1) return num - 1;
    return num >= 0 ? num : fallback;
  }

  if (Array.isArray(options) && options.length > 0) {
    const idx = options.findIndex(
      (o) =>
        String(o).trim().toLowerCase() === String(raw).trim().toLowerCase(),
    );
    if (idx !== -1) return idx;
  }

  return fallback;
};

const getImportQuestionContent = (q) => ({
  text:
    q.text?.en ??
    q.questionText ??
    q.question_text ??
    q.question ??
    (typeof q.text === "string" ? q.text : ""),
  textHi:
    q.text?.hi ??
    q.text?.hn ??
    q.text?.hin ??
    q.questionTextHi ??
    q.question_text_hi ??
    null,
  options: q.options_bilingual?.en ?? q.options ?? [],
  optionsHi:
    q.options_bilingual?.hi ??
    q.options_bilingual?.hn ??
    q.options_bilingual?.hin ??
    q.optionsHi ??
    q.options_hi ??
    null,
});

const getImportAnswer = (q, options) => {
  const raw = getRawImportAnswer(q);
  if (getQuestionResponseType(q) !== "choice") return raw;
  if (isMultipleChoiceKey(q) && Array.isArray(raw)) {
    return raw.map((value) =>
      parseCorrectOption(
        q.correct_option_id === raw || q.correctOptionId === raw
          ? { correct_option_id: value }
          : { correctAnswer: value },
        options,
        null,
      ),
    );
  }
  return parseCorrectOption(q, options, null);
};

// ─── Find-only resolver (no auto-create) ────────────────────────────────────

async function findSlug(client, table, slug, parentFilter = {}) {
  if (slug === null || slug === undefined || slug === "") return null;
  const parentKey = Object.entries(parentFilter)
    .map(([k, v]) => `${k}:${v}`)
    .join(",");
  const cacheKey = `find:${table}:${slug}:${parentKey}`;
  if (slugCache.has(cacheKey)) return slugCache.get(cacheKey);

  // If slug is a numeric ID, check primary key id directly
  const isNumeric =
    typeof slug === "number" ||
    (/^\d+$/.test(String(slug).trim()) && table !== "test_categories");
  if (isNumeric) {
    const numId = Number(slug);
    if (Number.isFinite(numId) && numId > 0) {
      const { rows } = await client.query(
        `SELECT id FROM ${table} WHERE id = $1 LIMIT 1`,
        [numId],
      );
      if (rows[0]?.id) {
        setBoundedCache(slugCache, cacheKey, rows[0].id, MAX_SLUG_CACHE);
        return rows[0].id;
      }
    }
  }

  // For test_categories, check numeric id if not a 4-digit year like 2024
  if (table === "test_categories" && typeof slug === "number") {
    const { rows } = await client.query(
      `SELECT id FROM test_categories WHERE id = $1 LIMIT 1`,
      [slug],
    );
    if (rows[0]?.id) {
      setBoundedCache(slugCache, cacheKey, rows[0].id, MAX_SLUG_CACHE);
      return rows[0].id;
    }
  }

  const strSlug = String(slug);
  const cfg = TABLE_CONFIG[table] || {
    findCols: ["slug", "name"],
    nameCol: "name",
  };
  const existingCols = await getTableColumns(client, table);

  let resultId = null;
  const parentEntries = Object.entries(parentFilter).filter(([k]) =>
    existingCols.has(k),
  );

  for (const col of cfg.findCols) {
    if (!existingCols.has(col)) continue;
    let querySql = `SELECT id FROM ${table} WHERE ${col} = $1`;
    const queryParams = [strSlug];
    parentEntries.forEach(([k, v], idx) => {
      querySql += ` AND "${k}" = $${idx + 2}`;
      queryParams.push(v);
    });
    querySql += " LIMIT 1";

    const { rows } = await client.query(querySql, queryParams);
    if (rows[0]?.id) {
      resultId = rows[0].id;
      break;
    }
  }

  if (!resultId) {
    // Fuzzy: try matching normalized slug against title/name/label
    const normalizedSlug = strSlug.replace(/[-_]/g, " ").toLowerCase().trim();
    for (const nameCol of ["title", "name", "label"]) {
      if (!existingCols.has(nameCol)) continue;
      let querySql = `SELECT id FROM ${table} WHERE LOWER(REPLACE(REPLACE(${nameCol}, '-', ' '), '_', ' ')) = $1`;
      const queryParams = [normalizedSlug];
      parentEntries.forEach(([k, v], idx) => {
        querySql += ` AND "${k}" = $${idx + 2}`;
        queryParams.push(v);
      });
      querySql += " LIMIT 1";

      const { rows } = await client.query(querySql, queryParams);
      if (rows[0]?.id) {
        resultId = rows[0].id;
        break;
      }
    }
  }

  if (resultId) {
    setBoundedCache(slugCache, cacheKey, resultId, MAX_SLUG_CACHE);
  }
  return resultId;
}

// ─── Upsert resolver (creates missing taxonomy rows) ─────────────────────────

const ALLOWED_UPSERT_TABLES = new Set([
  "exam_categories",
  "exams",
  "stages",
  "test_categories",
  "test_series",
  "subjects",
  "chapters",
  "topics",
  "subtopics",
]);

async function upsertSlug(client, table, slug, extra = {}) {
  if (slug === null || slug === undefined || slug === "") return null;
  if (!ALLOWED_UPSERT_TABLES.has(table)) {
    throw new Error(`Invalid table identifier for upsertSlug: ${table}`);
  }
  const cacheKey = `upsert:${table}:${slug}:${JSON.stringify(extra)}`;
  if (slugCache.has(cacheKey)) return slugCache.get(cacheKey);

  // If slug is a numeric ID, check primary key id directly
  const isNumeric =
    typeof slug === "number" ||
    (/^\d+$/.test(String(slug).trim()) && table !== "test_categories");
  if (isNumeric) {
    const numId = Number(slug);
    if (Number.isFinite(numId) && numId > 0) {
      const { rows } = await client.query(
        `SELECT id FROM ${table} WHERE id = $1 LIMIT 1`,
        [numId],
      );
      if (rows[0]?.id) {
        setBoundedCache(slugCache, cacheKey, rows[0].id, MAX_SLUG_CACHE);
        return rows[0].id;
      }
    }
  }

  if (table === "test_categories" && typeof slug === "number") {
    const { rows } = await client.query(
      `SELECT id FROM test_categories WHERE id = $1 LIMIT 1`,
      [slug],
    );
    if (rows[0]?.id) {
      setBoundedCache(slugCache, cacheKey, rows[0].id, MAX_SLUG_CACHE);
      return rows[0].id;
    }
  }

  const strSlug = String(slug);
  const cfg = TABLE_CONFIG[table] || {
    findCols: ["slug", "name"],
    nameCol: "name",
    extraCols: [],
  };

  // Check which columns actually exist on this table
  const existingCols = await getTableColumns(client, table);

  let resultId = null;
  // Try to find existing row by any of the findCols that exist
  for (const col of cfg.findCols) {
    if (!existingCols.has(col)) continue;
    const { rows } = await client.query(
      `SELECT id FROM ${table} WHERE ${col} = $1 LIMIT 1`,
      [strSlug],
    );
    if (rows[0]?.id) {
      resultId = rows[0].id;
      break;
    }
  }

  if (!resultId) {
    // Fuzzy: try matching normalized slug against title/name columns
    const normalizedSlug = strSlug.replace(/[-_]/g, " ").toLowerCase().trim();
    for (const nameCol of ["title", "name", "label"]) {
      if (!existingCols.has(nameCol)) continue;
      const { rows } = await client.query(
        `SELECT id FROM ${table} WHERE LOWER(REPLACE(REPLACE(${nameCol}, '-', ' '), '_', ' ')) = $1 LIMIT 1`,
        [normalizedSlug],
      );
      if (rows[0]?.id) {
        resultId = rows[0].id;
        break;
      }
    }
  }

  if (!resultId) {
    // Not found — insert new row with only columns that exist
    const displayName = strSlug
      .replace(/[-_]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const insertCols = [];
    const insertVals = [];

    const addCol = (col, val) => {
      if (existingCols.has(col)) {
        insertCols.push(col);
        insertVals.push(val);
      }
    };

    addCol("slug", slug);
    addCol(cfg.nameCol, displayName);
    for (const ec of cfg.extraCols) addCol(ec, true);
    if (existingCols.has("is_deleted")) addCol("is_deleted", false);
    for (const [k, v] of Object.entries(extra)) addCol(k, v);

    if (insertCols.length > 0) {
      const placeholders = insertCols.map((_, i) => `$${i + 1}`);
      const ins = `INSERT INTO ${table} (${insertCols.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders.join(", ")}) RETURNING id`;
      const spSlug = "sp_slug_" + Math.random().toString(36).slice(2, 8);
      await execSavepoint(client, "SAVEPOINT", spSlug);
      try {
        const insResult = await client.query(ins, insertVals);
        resultId = insResult.rows[0]?.id ?? null;
        await execSavepoint(client, "RELEASE SAVEPOINT", spSlug);
      } catch (insErr) {
        try {
          await execSavepoint(client, "ROLLBACK TO SAVEPOINT", spSlug);
        } catch {
          // ignore rollback error
        }
        // Race: a concurrent import inserted the same slug between our SELECT
        // and INSERT (e.g. two import-selected batches resolving "matriculation"
        // at once). Re-select instead of failing the whole test import.
        if (insErr?.code === "23505") {
          for (const col of cfg.findCols) {
            if (!existingCols.has(col)) continue;
            const { rows } = await client.query(
              `SELECT id FROM ${table} WHERE ${col} = $1 LIMIT 1`,
              [slug],
            );
            if (rows[0]?.id) {
              resultId = rows[0].id;
              break;
            }
          }
        }
        if (!resultId) throw insErr;
      }
    }
  }

  setBoundedCache(slugCache, cacheKey, resultId, MAX_SLUG_CACHE);
  return resultId;
}

async function resolveExamCategoryId(client, slug, strict = false) {
  return strict
    ? findSlug(client, "exam_categories", slug)
    : upsertSlug(client, "exam_categories", slug);
}

async function resolveExamId(client, slug, examCategorySlug, strict = false) {
  const extra = examCategorySlug ? { category_id: examCategorySlug } : {};
  return strict
    ? findSlug(client, "exams", slug)
    : upsertSlug(client, "exams", slug, extra);
}

async function resolveStageId(client, slug, examId, strict = false) {
  const STAGE_ALIASES = {
    "tier-1": "tier-1-pre",
    "tier-2": "tier-2-mains",
    tier1: "tier-1-pre",
    tier2: "tier-2-mains",
    prelims: "tier-1-pre",
    mains: "tier-2-mains",
    "phase-1": "tier-1-pre",
    "phase-2": "tier-2-mains",
  };
  const resolved = STAGE_ALIASES[slug] || slug;
  const extra = examId ? { exam_id: examId } : {};
  // Try exact match first, then try without prefix (e.g. "tier-1-pre" matches "tier-1")
  let id = strict
    ? await findSlug(client, "stages", resolved)
    : await upsertSlug(client, "stages", resolved, extra);
  if (!id) {
    // Fuzzy: try matching by name containing the slug
    const cols = await getTableColumns(client, "stages");
    if (cols.has("name") || cols.has("slug")) {
      const searchCol = cols.has("slug") ? "slug" : "name";
      const { rows } = await client.query(
        `SELECT id FROM stages WHERE ${searchCol} ILIKE $1 LIMIT 1`,
        [`%${resolved}%`],
      );
      if (rows[0]?.id) id = rows[0].id;
    }
  }
  return id;
}

/**
 * Resolve a test_categories slug to an id, scoped to the taxonomy that actually
 * applies to this import.
 *
 * The old version matched `slug` or `name` with no scope at all, so an import
 * for one exam could bind to another exam's identically-named node — the
 * taxonomy intentionally shares names like "Quantitative Aptitude" and "2026"
 * across branches, and a bare `WHERE slug = $1 LIMIT 1` cannot tell them apart.
 * It also hardcoded `|| 7` as the "year-based" parent id, which silently pointed
 * at whatever row happened to hold id 7 on that database.
 *
 * A year category must sit under a "Year Based" node; that node is now located
 * by slug and its id is used, and if it cannot be found the import refuses to
 * invent a parent.
 */
async function resolveTestCategoryId(client, slug, strict = false) {
  if (slug === null || slug === undefined || slug === "") return null;
  const strSlug = String(slug);
  const CATEGORY_ALIASES = {
    pyqs: "pyps",
    pyq: "pyps",
  };
  const resolved = CATEGORY_ALIASES[strSlug.toLowerCase()] || strSlug;

  if (/^\d{4}$/.test(resolved)) {
    const parentId = await findSlug(client, "test_categories", "year-based");
    if (!parentId) {
      // No Year Based root on this database — creating a year node with a null
      // parent would hide it from every series page. Refuse instead.
      throw new Error(
        `Cannot resolve year test category "${resolved}": no active ` +
          `"year-based" test_categories row exists on this database. ` +
          `Create it before importing.`,
      );
    }
    const extra = { parent_id: parentId };
    return strict
      ? findSlug(client, "test_categories", resolved)
      : upsertSlug(client, "test_categories", resolved, extra);
  }

  return strict
    ? findSlug(client, "test_categories", resolved)
    : upsertSlug(client, "test_categories", resolved);
}

async function resolveTestSeriesId(
  client,
  slug,
  stageId,
  categorySlug,
  strict = false,
) {
  const extra = {};
  if (stageId) extra.stage_id = stageId;
  if (categorySlug) extra.category = categorySlug;
  return strict
    ? findSlug(client, "test_series", slug)
    : upsertSlug(client, "test_series", slug, extra);
}

/**
 * Is the target series a Pro Pass series? Enforces the product rule that a Pro
 * series contains only Pro tests — checked at import time rather than trusting
 * the per-test `is_pro` flag the importer used to leave unset.
 */
async function isProTestSeries(client, seriesId) {
  const id = Number(seriesId);
  if (!Number.isFinite(id) || id <= 0) return false;
  try {
    const res = await client.query(
      "SELECT is_pro FROM test_series WHERE id = $1 LIMIT 1",
      [id],
    );
    return res.rows[0]?.is_pro === true;
  } catch {
    return false;
  }
}

async function resolveSubjectId(
  client,
  input,
  strict,
  { section = false } = {},
) {
  return resolveImportedSubject(input, {
    strict,
    section,
    find: (slug) => findSlug(client, "subjects", slug),
    create: (slug) => upsertSlug(client, "subjects", slug),
    findById: async (id) => {
      const { rows } = await client.query(
        "SELECT id, slug, name FROM subjects WHERE id = $1",
        [id],
      );
      return rows[0];
    },
  });
}

async function resolveChapterId(client, slug, subjectId, strict = false) {
  if (!slug) return null;
  const extra = {};
  if (subjectId) extra.subject_id = subjectId;
  return strict
    ? findSlug(client, "chapters", slug, extra)
    : upsertSlug(client, "chapters", slug, extra);
}

async function resolveTopicId(
  client,
  slug,
  subjectSlug,
  subjectId,
  strict = false,
) {
  if (!slug) return null;
  const extra = {};
  if (subjectSlug) extra.subject = subjectSlug;
  if (subjectId) extra.subject_id = subjectId;
  return strict
    ? findSlug(client, "topics", slug, extra)
    : upsertSlug(client, "topics", slug, extra);
}

async function resolveSubtopicId(client, slug, topicId, strict = false) {
  if (!slug) return null;
  const extra = {};
  if (topicId) extra.topic_id = topicId;
  return strict
    ? findSlug(client, "subtopics", slug, extra)
    : upsertSlug(client, "subtopics", slug, extra);
}

// ─── Unique slug check ────────────────────────────────────────────────────────

async function ensureUniqueSlug(client, slug) {
  const { rows } = await client.query(
    `SELECT id FROM tests WHERE slug = $1 LIMIT 1`,
    [slug],
  );
  if (rows.length === 0) return slug;
  return `${slug}-${Date.now()}`;
}

// ─── Pre-commit validation ────────────────────────────────────────────────────

function validateBeforeCommit(json, result) {
  const totalQuestionsFromSections = (json.sections || []).reduce(
    (sum, s) => sum + (s.questions || []).length,
    0,
  );

  if (
    json.totalQuestions &&
    totalQuestionsFromSections > 0 &&
    json.totalQuestions !== totalQuestionsFromSections
  ) {
    result.warnings.push(
      `totalQuestions (${json.totalQuestions}) does not match actual questions in sections (${totalQuestionsFromSections})`,
    );
  }

  for (const section of json.sections || []) {
    if (
      section.questionCount &&
      section.questions &&
      section.questionCount !== section.questions.length
    ) {
      result.warnings.push(
        `Section "${section.name}" questionCount (${section.questionCount}) does not match actual questions (${section.questions.length})`,
      );
    }
  }
}

// ─── Table column cache (prevents repeated info_schema queries) ──────────────

const columnCache = new Map();
const columnTypes = new Map();

async function getTableColumns(client, table) {
  if (columnCache.has(table)) return columnCache.get(table);
  const { rows } = await client.query(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = $1 AND table_schema = current_schema()`,
    [table],
  );
  const cols = new Set(rows.map((r) => r.column_name));
  setBoundedCache(columnCache, table, cols, MAX_COLUMN_CACHE, (evicted) =>
    columnTypes.delete(evicted),
  );
  columnTypes.set(
    table,
    new Map(rows.map((row) => [row.column_name, row.data_type])),
  );
  return cols;
}

function bindQuestionValue(column, value) {
  if (column !== "options" && column !== "options_hi") return value;
  if (columnTypes.get("questions")?.get(column) !== "ARRAY") {
    return JSON.stringify(value);
  }
  return Array.isArray(value)
    ? value.map((option) =>
        typeof option === "string" ? option : JSON.stringify(option),
      )
    : [];
}

export async function hasColumn(client, table, column) {
  const cols = await getTableColumns(client, table);
  return cols.has(column);
}

// ─── Standard section ordering for SSC CGL exams ──────────────────────────────
// Maps section/subject names to their standard display order in the actual exam
const SECTION_ORDER_MAP = {
  "logical reasoning": 1,
  reasoning: 1,
  "general intelligence and reasoning": 1,
  "general intelligence": 1,
  "general awareness": 2,
  "general knowledge": 2,
  "general studies": 2,
  gk: 2,
  gs: 2,
  "quantitative aptitude": 3,
  mathematics: 3,
  math: 3,
  maths: 3,
  "english language": 4,
  "english comprehension": 4,
  english: 4,
};

function getSectionDisplayOrder(sectionName, fallbackOrder) {
  const key = String(sectionName || "")
    .toLowerCase()
    .trim();
  return SECTION_ORDER_MAP[key] ?? fallbackOrder;
}

function safeInt(val, fallback = null) {
  if (val === null || val === undefined || val === "") return fallback;
  const num = parseInt(val, 10);
  return Number.isFinite(num) ? num : fallback;
}

function safeFloat(val, fallback = 0) {
  if (val === null || val === undefined || val === "") return fallback;
  const num = parseFloat(val);
  return Number.isFinite(num) ? num : fallback;
}

function safeYear(val, title = null) {
  if (val !== null && val !== undefined && val !== "") {
    const num = parseInt(val, 10);
    if (Number.isFinite(num) && num > 1900 && num < 2100) return num;
  }
  if (title) {
    const match = String(title).match(/\b(19\d\d|20\d\d)\b/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (Number.isFinite(num)) return num;
    }
  }
  return null;
}

// ─── Year extraction ───────────────────────────────────────────────────────────

function extractYear(json) {
  if (!json.isPyq) return null;
  if (json.pyqYear) return json.pyqYear;
  const seriesMatch = String(json.testSeriesId || "").match(/(\d{4})/);
  if (seriesMatch) return parseInt(seriesMatch[1], 10);
  const titleMatch = String(json.title || "").match(/(\d{4})/);
  if (titleMatch) return parseInt(titleMatch[1], 10);
  return null;
}

// ─── Status mapping ────────────────────────────────────────────────────────────

function mapStatus(jsonStatus) {
  const map = { published: "active", draft: "draft", archived: "archived" };
  return map[jsonStatus] || "draft";
}

const categoryPathCache = new Map();

async function getCategoryPath(client, categoryId) {
  if (!categoryId) return { pathIds: [], pathNames: [] };
  if (categoryPathCache.has(categoryId))
    return categoryPathCache.get(categoryId);

  const pathIds = [];
  const pathNames = [];
  let currentId = categoryId;

  while (currentId) {
    const res = await client.query(
      "SELECT id, name, parent_id FROM test_categories WHERE id = $1",
      [currentId],
    );
    if (res.rows.length > 0) {
      const cat = res.rows[0];
      pathIds.unshift(cat.id);
      pathNames.unshift(cat.name);
      currentId = cat.parent_id;
    } else {
      break;
    }
  }
  const result = { pathIds, pathNames };
  setBoundedCache(
    categoryPathCache,
    categoryId,
    result,
    MAX_CATEGORY_PATH_CACHE,
  );
  return result;
}

// ─── Helper: build INSERT dynamically based on existing columns ────────────────

export async function safeInsert(client, table, row, columns) {
  const existingCols = await getTableColumns(client, table);
  const cols = columns.filter((c) => existingCols.has(c));
  const vals = cols.map((c) => row[c]);
  const placeholders = cols.map((_, i) => `$${i + 1}`);

  const sql = `
    INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(", ")})
    VALUES (${placeholders.join(", ")})
    RETURNING id, ${cols.includes("title") ? "title, slug" : "name"}
  `;
  return client.query(sql, vals);
}

// ─── Main import function ─────────────────────────────────────────────────────

/**
 * Import a full-test JSON file (with nested sections and questions).
 *
 * @param {object} json       - The parsed JSON test object
 * @param {object} config     - Import config (userId, fileName, dryRun, skipDuplicates)
 * @returns {object}          - Import result with counts and errors
 */
const sourceIdentifier = (value) => {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).trim();
};

const getOfficialQuestionId = (question) =>
  sourceIdentifier(
    question?.officialQuestionId ??
      question?.official_question_id ??
      question?.externalQuestionId ??
      question?.external_question_id ??
      question?.id,
  );

const getOfficialPaperId = (test) => {
  const rawId = test.officialPaperId ?? test.official_paper_id;
  if (rawId === undefined) return null;
  const paperId = sourceIdentifier(rawId);
  if (!paperId || paperId.length > 100) {
    throw new Error(
      "officialPaperId must be a non-empty identifier up to 100 characters",
    );
  }
  const seen = new Set();
  for (const section of test.sections ?? []) {
    for (const question of section.questions ?? []) {
      const id = getOfficialQuestionId(question);
      if (!id || id.length > 100 || seen.has(id)) {
        throw new Error(
          "Official paper imports require a unique question identifier up to 100 characters for every question",
        );
      }
      seen.add(id);
    }
  }
  return paperId;
};

const normalizeImportTest = (test) =>
  test?.sections == null && Array.isArray(test?.questions)
    ? {
        ...test,
        sections: [
          { name: test.title || "Questions", questions: test.questions },
        ],
      }
    : test;

const parseImportPassageId = (value) => {
  if (!["number", "string"].includes(typeof value)) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : null;
};

export function preflightFullTestImport(input) {
  const test = normalizeImportTest(input);
  const errors = [];
  const add = (path, message) =>
    errors.push({ path, message: `${path}: ${message}` });
  const isRecord = (value) =>
    Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (!isRecord(test) || !Array.isArray(test.sections)) {
    add("sections", "Expected a full test with a sections array");
    return errors;
  }

  const passageKeys = new Set();
  if (test.passages !== undefined) {
    if (!Array.isArray(test.passages)) {
      add("passages", "Expected an array of shared passages");
    } else {
      for (const [pIdx, passage] of test.passages.entries()) {
        const pPath = `passages[${pIdx}]`;
        if (
          !isRecord(passage) ||
          typeof passage.content !== "string" ||
          !passage.content.trim()
        ) {
          add(pPath, "Expected a passage with text content");
        }
        const key = passage?.id ?? passage?.key;
        if (key != null) {
          if (passageKeys.has(String(key)))
            add(pPath, `Duplicate passage key "${key}"`);
          passageKeys.add(String(key));
        }
      }
    }
  }

  for (const [sectionIndex, section] of test.sections.entries()) {
    const sectionPath = `sections[${sectionIndex}]`;
    if (!isRecord(section) || !Array.isArray(section.questions)) {
      add(sectionPath, "Expected a section with a questions array");
      continue;
    }

    if (
      section.passageKey != null &&
      !passageKeys.has(String(section.passageKey))
    ) {
      add(sectionPath, `Unknown passageKey "${section.passageKey}"`);
    }
    for (const [index, q] of section.questions.entries()) {
      const path = `${sectionPath}.questions[${index}]`;
      if (!isRecord(q)) {
        add(path, "Expected a question object");
        continue;
      }

      const { text, textHi, options, optionsHi } = getImportQuestionContent(q);
      if (
        ![text, textHi].some(
          (value) => typeof value === "string" && value.trim(),
        )
      ) {
        add(path, "Missing question text");
      }
      if (
        (text != null && typeof text !== "string") ||
        (textHi != null && typeof textHi !== "string")
      ) {
        add(path, "Question text must be a string");
      }
      if (
        !Array.isArray(options) ||
        (optionsHi != null && !Array.isArray(optionsHi))
      ) {
        add(path, "Options must be arrays");
        continue;
      }
      if (
        options.length &&
        optionsHi?.length &&
        options.length !== optionsHi.length
      ) {
        add(path, "English and Hindi options must use the same positions");
      }

      const displayedOptions = options.length ? options : (optionsHi ?? []);
      const responseType = getQuestionResponseType(q);
      const key = getImportAnswer(q, displayedOptions);
      const keyPositions = Array.isArray(key) ? key : [key];
      if (
        responseType === "choice" &&
        (displayedOptions.length < 2 ||
          !keyPositions.length ||
          new Set(keyPositions).size !== keyPositions.length ||
          keyPositions.some(
            (position) =>
              !Number.isInteger(position) ||
              position < 0 ||
              position >= displayedOptions.length,
          ))
      ) {
        add(
          path,
          "Expected at least two choices and a valid choice answer key",
        );
      }
      if (q.passageKey != null && !passageKeys.has(String(q.passageKey))) {
        add(path, `Unknown passageKey "${q.passageKey}"`);
      }
      if (
        q.passageId != null &&
        q.passageId !== "" &&
        !parseImportPassageId(q.passageId)
      ) {
        add(path, "Expected a positive database passageId");
      }
      if (
        responseType === "numeric" &&
        (!["number", "string"].includes(typeof key) ||
          !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(
            String(key).trim(),
          ) ||
          !Number.isFinite(Number(key)))
      ) {
        add(path, "Expected a finite numeric answer");
      }
      if (
        responseType === "boolean" &&
        normalizeBooleanResponse(key) === null
      ) {
        add(path, "Expected a true or false answer");
      }
    }
  }
  return errors;
}

export async function importFullTest(input, config = {}) {
  const {
    userId = 1,
    fileName = "unknown.json",
    dryRun = false,
    skipDuplicates = true,
    strict = false,
    storageMode = "database",
  } = config;

  const json = normalizeImportTest(input);
  // Validate every occurrence before reserving database resources or writing files.
  const preflightErrors = preflightFullTestImport(json);
  const officialPaperId = preflightErrors.some(
    ({ path }) => path === "sections" || /^sections\[\d+\]$/.test(path),
  )
    ? null
    : getOfficialPaperId(json);
  if (preflightErrors.length) {
    if (dryRun) {
      return {
        testTitle: json?.title || "Untitled",
        errors: preflightErrors,
        warnings: [],
      };
    }
    const error = new Error(preflightErrors[0].message);
    error.details = preflightErrors;
    throw error;
  }
  const importFingerprint =
    !dryRun && (skipDuplicates || officialPaperId)
      ? createHash("sha256")
          .update(
            JSON.stringify([storageMode, strict, json], (_key, value) =>
              value && typeof value === "object" && !Array.isArray(value)
                ? Object.fromEntries(
                    Object.keys(value)
                      .sort()
                      .map((key) => [key, value[key]]),
                  )
                : value,
            ),
          )
          .digest("hex")
      : null;

  let client;
  const result = {
    testId: null,
    testTitle: json.title || "Untitled",
    sectionsCreated: 0,
    questionsCreated: 0,
    questionsSkipped: 0,
    errors: [],
    warnings: [],
    ...(officialPaperId ? { officialPaperId } : {}),
  };
  let previousRevision = null;

  // Reset column cache and slug cache per import (tables may have changed)
  columnCache.clear();
  columnTypes.clear();
  slugCache.clear();
  categoryPathCache.clear();

  try {
    client = await pool.connect();
    await client.query("BEGIN");
    await applyIdentityGucs(client);
    const requestedPassages = (json.sections || []).flatMap((section, sIdx) =>
      section.questions.flatMap((q, index) => {
        const id = parseImportPassageId(q.passageId);
        if (
          !id ||
          q.passageKey != null ||
          (typeof q.passage === "string" && q.passage.trim())
        )
          return [];
        return [{ id, path: `sections[${sIdx}].questions[${index}]` }];
      }),
    );
    if (requestedPassages.length) {
      const { rows } = await client.query(
        "SELECT id FROM passages WHERE id = ANY($1::int[]) FOR KEY SHARE",
        [[...new Set(requestedPassages.map(({ id }) => id))]],
      );
      const found = new Set(rows.map(({ id }) => Number(id)));
      const errors = requestedPassages
        .filter(({ id }) => !found.has(id))
        .map(({ id, path }) => ({
          path,
          message: `${path}: Unknown passageId "${id}"`,
        }));
      if (errors.length) {
        if (dryRun) {
          await client.query("ROLLBACK");
          return { ...result, errors };
        }
        const error = new Error(errors[0].message);
        error.details = errors;
        throw error;
      }
    }
    const questionMedia = await loadImportQuestionMedia(
      client,
      json.sections || [],
    );

    if (importFingerprint) {
      const identity = JSON.stringify({ importFingerprint });
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [
          officialPaperId
            ? `official-paper:${officialPaperId}`
            : `full-test-import:${importFingerprint}`,
        ],
      );
      const { rows } = await client.query(
        `SELECT t.id, t.title, il.total_records, il.metadata
         FROM import_logs il
         JOIN tests t ON t.id::text = il.metadata->>'testId'
         WHERE il.metadata @> $1::jsonb
           AND il.source IN ('full-test-json', 'full-test-json-file')
           AND il.failed = 0
           AND to_jsonb(t)->>'deleted_at' IS NULL
           AND to_jsonb(t)->>'is_deleted' IS DISTINCT FROM 'true'
         ORDER BY il.created_at DESC
         LIMIT 1`,
        [identity],
      );
      if (rows[0]) {
        result.testId = rows[0].id;
        result.testTitle = rows[0].title;
        result.questionsSkipped = Number(rows[0].total_records ?? 0);
        if (officialPaperId) {
          result.revision = Number(rows[0].metadata?.officialRevision ?? 1);
        }
        result.warnings.push(
          "This file was already imported. The existing test was reused.",
        );
        await client.query("COMMIT");
        return result;
      }
    }

    if (officialPaperId && !dryRun) {
      const { rows } = await client.query(
        `SELECT metadata
         FROM import_logs
         WHERE metadata @> $1::jsonb
           AND source IN ('full-test-json', 'full-test-json-file')
         ORDER BY id DESC LIMIT 1`,
        [JSON.stringify({ officialPaperId })],
      );
      previousRevision = rows[0]?.metadata ?? null;
      result.revision = Number(previousRevision?.officialRevision ?? 0) + 1;
      if (previousRevision) {
        result.previousTestId = previousRevision.testId;
        result.warnings.push(
          "A revised paper was imported as a draft. Prior attempts retain their original test.",
        );
      }
    }

    // ── 1. Resolve FKs from slugs ──────────────────────────────────────────

    const examCategoryId = json.examCategoryId
      ? await resolveExamCategoryId(client, json.examCategoryId, strict)
      : null;
    if (json.examCategoryId && !examCategoryId) {
      result.warnings.push(
        `examCategoryId "${json.examCategoryId}" not found${strict ? " — create it first" : " — proceeding without it"}`,
      );
    }

    const examId = json.examId
      ? await resolveExamId(client, json.examId, examCategoryId, strict)
      : null;

    const stageId = json.stageId
      ? await resolveStageId(client, json.stageId, examId, strict)
      : null;

    let testCategoryId = json.categoryId
      ? await resolveTestCategoryId(client, json.categoryId, strict)
      : null;

    const subCatSlug =
      json.subCategoryId || json.subCategory || json.subcategory;
    if (subCatSlug) {
      // A sub-category may only REPLACE the category when no category was
      // declared. Previously it overwrote unconditionally, so a payload that
      // said categoryId "mock-tests" + subCategoryId "sectional" was filed
      // under Sectional with the declared category silently discarded.
      if (testCategoryId) {
        result.warnings.push(
          `Both categoryId ("${json.categoryId}") and subCategoryId ` +
            `("${subCatSlug}") provided — keeping categoryId and ignoring ` +
            `the sub-category.`,
        );
      } else {
        // Try to extract a year from slugs like "pyqs-year-based-2019"
        const yearMatch = String(subCatSlug).match(/(\d{4})/);
        testCategoryId = await resolveTestCategoryId(
          client,
          yearMatch ? yearMatch[1] : subCatSlug,
          strict,
        );
      }
    }

    const seriesId = json.testSeriesId
      ? await resolveTestSeriesId(
          client,
          json.testSeriesId,
          stageId,
          json.examCategoryId,
          strict,
        )
      : null;

    if (json.examId && !examId) {
      result.warnings.push(
        `examId "${json.examId}" not found${strict ? " — create it first" : " — proceeding without it"}`,
      );
    }
    if (json.stageId && !stageId) {
      result.warnings.push(
        `stageId "${json.stageId}" not found${strict ? " — create it first" : " — proceeding without it"}`,
      );
    }
    if (json.categoryId && !testCategoryId) {
      result.warnings.push(
        `categoryId "${json.categoryId}" not found${strict ? " — create it first" : " — proceeding without it"}`,
      );
    }
    if (json.testSeriesId && !seriesId) {
      result.warnings.push(
        `testSeriesId "${json.testSeriesId}" not found${strict ? " — create it first" : " — proceeding without it"}`,
      );
    }

    const categoryError = await getTestCategoryScopeError(
      client,
      testCategoryId,
      seriesId,
      [stageId],
    );
    if (categoryError) throw new Error(categoryError);

    // Access level for the row below. `tests.type` has a column default of
    // 'Pro' while `tests.is_pro` defaults to false, and this importer set
    // neither — which is how every imported row ended up with is_pro = false
    // and a series header advertising free tests for a fully-Pro series.
    // Rule (agreed 2026-10-17): a Pro test series contains only Pro tests; a
    // non-Pro series may hold a mix of free and Pro tests.
    const seriesIsPro = seriesId
      ? await isProTestSeries(client, seriesId)
      : false;
    const rowType = String(json.type || json.accessType || "Pro");
    const rowIsPro = seriesIsPro || rowType.toLowerCase() === "pro";

    // ── 1b. Pre-commit validation ─────────────────────────────────────────

    validateBeforeCommit(json, result);

    // ── 2. Build test INSERT ───────────────────────────────────────────────

    let slug =
      json.slug ||
      `${(json.title || "test")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")}`;
    if (!dryRun) {
      slug = await ensureUniqueSlug(client, slug);
    }
    const year = extractYear(json);

    const { pathIds, pathNames } = await getCategoryPath(
      client,
      testCategoryId,
    );

    const testRow = {
      title: json.title || "Untitled",
      short_title: json.shortTitle || null,
      slug,
      description: json.description || "",
      thumbnail: json.thumbnail || null,
      banner: json.banner || null,
      category: json.category || (json.isPyq || year ? "PYPs" : "Mock Tests"),
      sub_category:
        json.subCategory ||
        (year
          ? String(year)
          : json.subCategoryId
            ? String(json.subCategoryId)
                .replace(/[-_]/g, " ")
                .replace(/\b\w/g, (c) => c.toUpperCase())
            : null),
      exam_category_id: safeInt(examCategoryId),
      test_type: json.testType || "full-length",
      status: previousRevision
        ? "draft"
        : json.status
          ? mapStatus(json.status)
          : "published",
      difficulty: json.difficulty || "medium",
      duration: safeInt(json.duration, 60),
      total_questions: safeInt(json.totalQuestions, 0),
      total_marks: safeInt(json.totalMarks, 0),
      negative_marking: safeFloat(
        json.negativeMarking ?? json.negative_marking ?? json.negativeMarks,
        0,
      ),
      is_active: true,
      is_pyq: json.isPyq || (year ? true : false),
      year: safeYear(year, json.title) || safeYear(json.year, json.title),
      pyq_year:
        safeYear(year, json.title) ||
        safeYear(json.pyqYear, json.title) ||
        safeYear(json.year, json.title),
      is_live: json.isLive ?? false,
      type: rowType,
      is_pro: rowIsPro,
      is_coming_soon: json.isComingSoon ?? false,
      is_featured: json.isFeatured ?? false,
      passing_marks: safeInt(json.passingMarks, 0),
      cutoff_marks: json.cutoffMarks ? JSON.stringify(json.cutoffMarks) : null,
      question_language_mode: json.questionLanguageMode || "bilingual",
      languages: JSON.stringify(json.languages || ["en"]),
      series_id: safeInt(seriesId),
      stage_id: safeInt(stageId),
      test_category_id: safeInt(testCategoryId),
      exam_id: safeInt(examId),
      category_path_ids: JSON.stringify(pathIds),
      category_path_names: JSON.stringify(pathNames),
      tags: json.tags || [],
      // Config JSONB blocks
      show_config: JSON.stringify({
        calculator: json.showCalculator ?? false,
        questionPalette: json.showQuestionPalette ?? true,
        sectionPalette: json.showSectionPalette ?? true,
        timer: json.showTimer ?? true,
        bookmark: json.allowBookmark ?? true,
        reportIssue: json.allowReportIssue ?? true,
      }),
      timing_config: JSON.stringify(
        (() => {
          const policy = normalizeTimingPolicy({
            ...(json.timingConfig || {}),
            ...(json.timingPolicy || {}),
          });
          return { ...policy, hasSectionalTiming: isSectionalTiming(policy) };
        })(),
      ),
      optional_section_config: JSON.stringify(json.optionalSectionConfig || {}),
      attempt_rules: JSON.stringify(json.attemptRules || {}),
      analysis_config: JSON.stringify(json.analysisConfig || {}),
      access_config: JSON.stringify(json.access || { type: "free" }),
      availability: JSON.stringify(json.availability || {}),
      seo: JSON.stringify(json.seo || {}),
      proctoring: JSON.stringify({
        enabled: json.proctoringEnabled ?? false,
        cameraMonitoring: json.cameraMonitoring ?? false,
        tabSwitchLimit: json.tabSwitchLimit ?? 0,
        copyPasteDisabled: json.copyPasteDisabled ?? false,
      }),
      adaptive: JSON.stringify({
        enabled: json.adaptiveTest ?? false,
        algorithm: json.adaptiveAlgorithm || null,
      }),
      features: JSON.stringify({
        certificate: json.certificateEnabled ?? false,
        leaderboard: json.leaderboardEnabled ?? true,
      }),
      // Legacy fields
      shuffle_questions: json.shuffleQuestions ?? false,
      shuffle_options: json.shuffleOptions ?? true,
      allow_review: json.allowReview ?? true,
      max_attempts: json.attemptRules?.maxAttempts || 0,
      instructions: Array.isArray(json.instructions)
        ? json.instructions.join("\n")
        : json.instructions || null,
      version: result.revision ?? (json.version || 1),
      imported_from: "full-test-json",
      source_test_id: officialPaperId ?? String(json.id || ""),
      content_source: storageMode === "json-file" ? "json-file" : "database",
      content_path: null,
    };

    // Dynamic columns list (skip columns that don't exist in DB yet)
    const testCols = Object.keys(testRow);
    let testResult;
    if (dryRun) {
      testResult = {
        rows: [{ id: -1, title: testRow.title, slug: testRow.slug }],
      };
    } else {
      // Filter out columns that don't exist in the actual DB
      const cols = await getTableColumns(client, "tests");
      const validCols = testCols.filter((c) => cols.has(c));
      const validVals = validCols.map((c) => testRow[c]);
      const validPlaceholders = validCols.map((_, i) => `$${i + 1}`);
      const dynamicSql = `
          INSERT INTO tests (${validCols.map((c) => `"${c}"`).join(", ")})
          VALUES (${validPlaceholders.join(", ")})
          RETURNING id, title, slug
        `;
      testResult = await client.query(dynamicSql, validVals);
    }

    const testDbId = testResult.rows[0].id;
    result.testId = testDbId;

    // ── JSON-FILE MODE: save content to file, skip DB inserts for sections/questions ──

    if (storageMode === "json-file" && !dryRun) {
      const contentPayload = {
        testId: testDbId,
        title: json.title || "Untitled",
        slug,
        duration: json.duration || 60,
        totalQuestions: json.totalQuestions || 0,
        totalMarks: json.totalMarks || 0,
        negativeMarking:
          json.negativeMarking ??
          json.negative_marking ??
          json.negativeMarks ??
          0,
        passages: json.passages || [],
        sections: (json.sections || []).map((section, sIdx) => ({
          passageKey: section.passageKey ?? null,
          name: section.name || "Untitled Section",
          subjectId: section.subjectId || null,
          description: section.description || null,
          duration: section.duration || null,
          timeLimit: section.timeLimit ?? section.time_limit ?? null,
          componentLevel:
            section.componentLevel ??
            section.component_level ??
            section.level ??
            "section",
          parentId: section.parentId ?? section.parent_id ?? null,
          parentName:
            section.parentName ??
            section.parent_name ??
            section.parentSection ??
            null,
          parentIndex: section.parentIndex ?? null,
          questionCount:
            section.questionCount || (section.questions || []).length,
          maxMarks: section.maxMarks || 0,
          negativeMarking:
            section.negativeMarking ??
            section.negative_marking ??
            section.negativeMarks ??
            0,
          mandatory: section.mandatory ?? true,
          optional: section.optional ?? false,
          qualifying: section.qualifying ?? false,
          displayOrder: getSectionDisplayOrder(
            section.name,
            section.order ?? sIdx + 1,
          ),
          instructions: section.instructions || [],
          questions: (section.questions || []).map((q, qi) => {
            const {
              text: qText,
              textHi: qTextHi,
              options: qOptions,
              optionsHi: qOptionsHi,
            } = getImportQuestionContent(q);
            const qExplanation =
              q.solution_bilingual?.en || q.solution || q.explanation || "";
            const qExplanationHi =
              q.solution_bilingual?.hi ||
              q.solution_bilingual?.hn ||
              q.solution_bilingual?.hin ||
              q.explanationHi ||
              q.explanation_hi ||
              null;
            const qCorrect = getImportAnswer(
              q,
              qOptions.length ? qOptions : (qOptionsHi ?? []),
            );
            const { optionIds, correctOptionIds } =
              buildImportedQuestionIdentity(q, {}, qCorrect);
            return {
              passageKey: q.passageKey ?? null,
              passage: q.passage ?? null,
              passageHi: q.passageHi ?? q.passage_hi ?? null,
              passageTitle: q.passageTitle ?? null,
              passageId: parseImportPassageId(q.passageId),
              optionIds,
              correctOptionIds,
              id: officialPaperId
                ? getOfficialQuestionId(q)
                : q.id || `q-${sIdx}-${qi}`,
              externalQuestionId: officialPaperId
                ? getOfficialQuestionId(q)
                : String(q.id || ""),
              ...getReviewSpeedGuidance(q),
              sourceConfig: {
                ...(q.source &&
                typeof q.source === "object" &&
                !Array.isArray(q.source)
                  ? q.source
                  : {}),
                ...(officialPaperId
                  ? {
                      officialPaperId,
                      officialQuestionId: getOfficialQuestionId(q),
                      officialRevision: result.revision,
                    }
                  : {}),
              },
              questionText: qText,
              questionTextHi: qTextHi,
              options: qOptions,
              optionsHi: qOptionsHi,
              correctOption: qCorrect,
              explanation: qExplanation,
              explanationHi: qExplanationHi,
              imageAssetId: questionMedia.get(q)?.imageId ?? null,
              difficulty: q.difficulty || "medium",
              marks: q.marks || 2,
              negativeMarks:
                q.negativeMarks ?? q.negativeMarking ?? q.negative ?? 0,
              type: getQuestionType(q),
              subjectId: q.subjectId || section.subjectId || null,
              chapterId: q.chapterId || null,
              topicId: q.topicId || null,
              subtopicId: q.subtopicId || null,
              tags: q.tags || [],
              estimatedTime: q.estimatedTime || null,
              questionNumber: qi + 1,
            };
          }),
        })),
      };

      const totalQs = contentPayload.sections.reduce(
        (sum, s) => sum + s.questions.length,
        0,
      );
      contentPayload.totalQuestions = totalQs;

      // File-backed papers still require real section timing rows. If the
      // source omits or ambiguously groups them, retain the content as a draft
      // with an actionable warning instead of publishing an impossible test.
      let fileTimingRows = [];
      try {
        fileTimingRows = planFileTimingSections(
          testRow,
          contentPayload.sections,
        );
      } catch (error) {
        if (error.code !== "TIMING_CONFIGURATION_INVALID") throw error;
        await client.query(
          "UPDATE tests SET status = 'draft', is_live = false WHERE id = $1",
          [testDbId],
        );
        result.warnings.push(error.message);
      }
      await insertFileTimingSections(
        client,
        testDbId,
        testCategoryId,
        fileTimingRows,
      );

      const relPath = await saveVersionedTestContent(testDbId, contentPayload);

      await client.query(
        `UPDATE tests SET content_path = $1, total_questions = $2, total_marks = $3, updated_at = NOW() WHERE id = $4`,
        [relPath, totalQs, json.totalMarks || 0, testDbId],
      );

      result.sectionsCreated = contentPayload.sections.length;
      result.questionsCreated = totalQs;
      result.contentPath = relPath;

      // Log the import
      await client.query(
        `INSERT INTO import_logs (imported_by, source, file_name, total_records, imported, skipped, failed, errors, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
        [
          userId,
          "full-test-json-file",
          fileName,
          totalQs,
          totalQs,
          0,
          0,
          JSON.stringify([]),
          JSON.stringify({
            testId: testDbId,
            importFingerprint,
            ...(officialPaperId
              ? {
                  officialPaperId,
                  officialRevision: result.revision,
                  previousTestId: result.previousTestId ?? null,
                }
              : {}),
            testTitle: result.testTitle,
            sectionsCreated: result.sectionsCreated,
            contentPath: relPath,
            warnings: result.warnings,
          }),
        ],
      );

      await client.query("COMMIT");
      return result;
    }

    // ── 2b. Shared passages ──────────────────────────────────────────────
    // Top-level passages are created once and referenced by key from
    // questions; inline question passages are deduped by content hash.
    const passageKeyToId = new Map();
    const passageContentToId = new Map();
    let syntheticPassageId = -1000;
    let passagesCreatedCount = 0;
    const ensureImportedPassage = async (raw) => {
      const content = typeof raw?.content === "string" ? raw.content : null;
      if (!content) return null;
      const contentHi = raw.contentHi ?? raw.content_hi ?? null;
      const hash = createHash("sha256")
        .update(JSON.stringify([content, contentHi]))
        .digest("hex");
      if (passageContentToId.has(hash)) return passageContentToId.get(hash);
      let dbId;
      if (dryRun) {
        dbId = syntheticPassageId--;
      } else {
        const inserted = await client.query(
          `INSERT INTO passages (title, content, content_hi)
           VALUES ($1, $2, $3) RETURNING id`,
          [raw.title || null, content, contentHi],
        );
        dbId = inserted.rows[0].id;
        const blankKeys = [
          ...new Set(
            [...content.matchAll(/\{\{blank:([0-9]+)\}\}/g)].map((m) => m[1]),
          ),
        ];
        if (blankKeys.length) {
          await client.query(
            `INSERT INTO passage_blanks (passage_id, blank_key)
             VALUES ${blankKeys.map((_, i) => `($1, $${i + 2})`).join(", ")}
             ON CONFLICT DO NOTHING`,
            [dbId, ...blankKeys],
          );
        }
      }
      passageContentToId.set(hash, dbId);
      passagesCreatedCount++;
      return dbId;
    };
    for (const passage of json.passages || []) {
      const dbId = await ensureImportedPassage(passage);
      const key = passage?.id ?? passage?.key;
      if (dbId != null && key != null) {
        passageKeyToId.set(String(key), dbId);
      }
    }
    result.passagesCreated = passagesCreatedCount;

    // ── 3. Process sections ────────────────────────────────────────────────

    const sections = json.sections || [];
    let globalQuestionNumber = 0;
    const seenExternalIds = new Set();
    const createdSections = [];

    for (let sIdx = 0; sIdx < sections.length; sIdx++) {
      const section = sections[sIdx];
      const subjectId = section.subjectId
        ? await resolveSubjectId(client, section.subjectId, strict, {
            section: true,
          })
        : null;
      if (section.subjectId && subjectId == null) {
        result.warnings.push(
          `Section "${section.name || section.id || sIdx + 1}" kept its label without creating a curriculum subject. Map its questions individually where needed.`,
        );
      }

      const sectionRow = {
        name: section.name || "Untitled Section",
        category_id: testCategoryId,
        test_id: testDbId,
        description: section.description || null,
        duration: section.duration ? Math.round(section.duration / 60) : null,
        time_limit: section.duration || null,
        display_order: getSectionDisplayOrder(
          section.name,
          section.order ?? sIdx + 1,
        ),
        question_count: section.questionCount || 0,
        total_marks: section.maxMarks || 0,
        negative_marking:
          section.negativeMarking ??
          section.negative_marking ??
          section.negativeMarks ??
          0,
        subject_id: subjectId,
        mandatory: section.mandatory ?? true,
        optional: section.optional ?? false,
        qualifying: section.qualifying ?? false,
        is_qualifying: section.qualifying ?? false,
        allow_navigation: section.allowNavigation ?? true,
        is_locked: section.isLocked ?? false,
        shuffle_questions: section.shuffleQuestions ?? false,
        instructions: JSON.stringify(section.instructions || []),
        section_code: section.id || null,
        component_level: section.componentLevel || section.level || "section",
        code: section.code || null,
        is_active: true,
      };

      let sectionResult;
      if (dryRun) {
        sectionResult = { rows: [{ id: -1, name: sectionRow.name }] };
      } else {
        const cols = await getTableColumns(client, "test_sections");
        const validCols = Object.keys(sectionRow).filter((c) => cols.has(c));
        const validVals = validCols.map((c) => sectionRow[c]);
        const validPlaceholders = validCols.map((_, i) => `$${i + 1}`);
        const sectionSql = `
          INSERT INTO test_sections (${validCols.map((c) => `"${c}"`).join(", ")})
          VALUES (${validPlaceholders.join(", ")})
          RETURNING id, name
        `;
        sectionResult = await client.query(sectionSql, validVals);
      }

      const sectionDbId = sectionResult.rows[0].id;
      result.sectionsCreated++;
      createdSections.push({
        dbId: sectionDbId,
        name: sectionRow.name,
        raw: section,
      });

      // ── 4. Process questions in this section (Batch Multi-Row Insert) ───

      const questions = section.questions || [];
      const validQRows = [];

      for (let qi = 0; qi < questions.length; qi++) {
        const q = questions[qi];
        // Savepoint per question: prep runs taxonomy upserts (writes). If one
        // fails we must roll back to here — otherwise the aborted transaction
        // poisons every later statement with misleading "current transaction
        // is aborted" errors and fails the whole test.
        const safeSpName = `qprep_${Number(sIdx)}_${Number(qi)}`;
        const savepointSql = "SAVEPOINT " + '"' + safeSpName + '"';
        await client.query(savepointSql);
        try {
          // ── Resolve subjectId on question level (may differ from section)
          const qSubjectSlug = q.subjectId || section.subjectId || "general";
          const qSubjectId = q.subjectId
            ? await resolveSubjectId(client, q.subjectId, strict)
            : subjectId;

          // ── Resolve chapter/topic/subtopic slugs to INT FK IDs
          const chapterId = q.chapterId
            ? await resolveChapterId(client, q.chapterId, qSubjectId, strict)
            : null;
          const topicId = q.topicId
            ? await resolveTopicId(
                client,
                q.topicId,
                qSubjectSlug,
                qSubjectId,
                strict,
              )
            : null;
          const subtopicId = q.subtopicId
            ? await resolveSubtopicId(client, q.subtopicId, topicId, strict)
            : null;

          // ── Bilingual text extraction (support Hindi-only questions)
          const {
            text: questionText,
            textHi: questionTextHi,
            options,
            optionsHi,
          } = getImportQuestionContent(q);

          const explanation =
            q.solution_bilingual?.en || q.solution || q.explanation || "";
          const explanationHi =
            q.solution_bilingual?.hi ||
            q.solution_bilingual?.hn ||
            q.solution_bilingual?.hin ||
            q.explanationHi ||
            q.explanation_hi ||
            null;

          const correctOption = getImportAnswer(
            q,
            options.length ? options : (optionsHi ?? []),
          );
          const type = getQuestionType(q);
          const isChoice = getQuestionResponseType(q) === "choice";

          // ── Skip if no question text in either language
          if (!questionText && !questionTextHi) {
            result.questionsSkipped++;
            continue;
          }
          // ── In-memory Dedup check
          const externalQId = officialPaperId
            ? getOfficialQuestionId(q)
            : String(q.id || "");
          if (skipDuplicates && externalQId) {
            if (seenExternalIds.has(externalQId)) {
              result.questionsSkipped++;
              continue;
            }
            seenExternalIds.add(externalQId);
          }

          // ── Shared passage resolution ──
          let passageDbId = null;
          if (
            q.passageKey != null &&
            passageKeyToId.has(String(q.passageKey))
          ) {
            passageDbId = passageKeyToId.get(String(q.passageKey));
          } else if (typeof q.passage === "string" && q.passage.trim()) {
            passageDbId = await ensureImportedPassage({
              title: q.passageTitle || null,
              content: q.passage,
              contentHi: q.passageHi ?? q.passage_hi ?? null,
            });
          } else {
            passageDbId =
              parseImportPassageId(q.passageId) ??
              (section.passageKey != null
                ? (passageKeyToId.get(String(section.passageKey)) ?? null)
                : null);
          }

          const sourceConfig = {
            ...(q.source &&
            typeof q.source === "object" &&
            !Array.isArray(q.source)
              ? q.source
              : {}),
            ...getReviewSpeedGuidance(q),
            ...(!isChoice || Array.isArray(correctOption)
              ? { correctAnswerValue: correctOption }
              : {}),
            ...(officialPaperId
              ? {
                  officialPaperId,
                  officialQuestionId: externalQId,
                  officialRevision: result.revision,
                }
              : {}),
          };
          const { optionIds, correctOptionIds } = buildImportedQuestionIdentity(
            q,
            sourceConfig,
            correctOption,
          );
          if (optionIds.length) {
            sourceConfig.questionOptionIdentity = {
              version: 1,
              ids: optionIds,
            };
          }
          if (correctOptionIds.length) {
            sourceConfig.questionAnswerIdentity = {
              version: 1,
              ids: correctOptionIds,
            };
          }

          const qRow = {
            question_text: questionText || questionTextHi || "",
            question_text_hi: questionTextHi,
            options,
            options_hi: optionsHi || [],
            passage_id: passageDbId,
            option_ids: optionIds.length ? optionIds : null,
            correct_option_ids: correctOptionIds.length
              ? correctOptionIds
              : null,
            directions: q.directions || null,
            directions_hi: q.directionsHi || q.directions_hi || null,
            question_format:
              q.questionFormat || q.question_format || q.format || null,
            correct_option:
              Number.isInteger(correctOption) &&
              correctOption >= -2147483648 &&
              correctOption <= 2147483647
                ? correctOption
                : null,
            explanation,
            explanation_hi: explanationHi,
            image_asset_id: questionMedia.get(q)?.imageId ?? null,
            difficulty: q.difficulty || "medium",
            marks: q.marks || 2,
            negative_marks:
              q.negativeMarks ?? q.negativeMarking ?? q.negative ?? 0,
            type,
            question_type: type,
            status: mapStatus(q.status),
            section: q.section || section.name || null,
            subject_id: qSubjectId,
            test_id: testDbId,
            external_question_id: externalQId,
            estimated_time: q.estimatedTime || null,
            language: (q.languages || ["en"])[0] || "en",
            languages: q.languages || ["en"],
            source_config: sourceConfig,
            exam_category_ids:
              q.examCategoryIds && q.examCategoryIds.length > 0
                ? q.examCategoryIds
                : examCategoryId
                  ? [examCategoryId]
                  : [],
            exam_ids:
              q.examIds && q.examIds.length > 0
                ? q.examIds
                : examId
                  ? [examId]
                  : [],
            question_stage_ids:
              q.stageIds && q.stageIds.length > 0
                ? q.stageIds
                : stageId
                  ? [stageId]
                  : [],
            chapter_id: chapterId,
            topic_id: topicId,
            subtopic_id: subtopicId,
            concept_ids: q.conceptIds || [],
            skill_ids: q.skillIds || [],
            tags: q.tags || [],
            chapter_ids: q.chapterIds || [],
            topic_ids: q.topicIds || [],
            subtopic_ids: q.subtopicIds || [],
            ai_generated: q.aiGenerated ?? false,
            question_number: ++globalQuestionNumber,
            is_active: true,
          };

          validQRows.push({ qRow, qi, originalQ: q });
          const releaseSql = "RELEASE SAVEPOINT " + '"' + safeSpName + '"';
          await client.query(releaseSql);
        } catch (qPrepErr) {
          try {
            const rollbackSql =
              "ROLLBACK TO SAVEPOINT " + '"' + safeSpName + '"';
            await client.query(rollbackSql);
          } catch (_) {
            void _;
          }
          result.errors.push({
            questionId: q.id || "unknown",
            sectionId: section.name || "unknown",
            message: qPrepErr.message,
          });
          result.questionsSkipped++;
        }
      }

      if (dryRun) {
        result.questionsCreated += validQRows.length;
      } else if (validQRows.length > 0) {
        const batchSavepoint = `batch_sec_${String(sIdx).replace(/[^0-9]/g, "")}`;
        const batchSavepointSql = `SAVEPOINT "${batchSavepoint}"`;
        const batchReleaseSql = `RELEASE SAVEPOINT "${batchSavepoint}"`;
        const batchRollbackSql = `ROLLBACK TO SAVEPOINT "${batchSavepoint}"`;
        try {
          await client.query(batchSavepointSql);

          // Batch Multi-Row Insert into questions
          const cols = await getTableColumns(client, "questions");
          const validColNames = Object.keys(validQRows[0].qRow).filter((c) =>
            cols.has(c),
          );

          const allVals = [];
          const rowPlaceholders = [];

          validQRows.forEach((item) => {
            const placeholders = [];
            validColNames.forEach((col) => {
              allVals.push(bindQuestionValue(col, item.qRow[col]));
              placeholders.push(`$${allVals.length}`);
            });
            rowPlaceholders.push(`(${placeholders.join(", ")})`);
          });

          const batchQSql = `
            INSERT INTO questions (${validColNames.map((c) => `"${c}"`).join(", ")})
            VALUES ${rowPlaceholders.join(",\n")}
            RETURNING id, external_question_id, question_number
          `;

          const qInsertResult = await client.query(batchQSql, allVals);

          // Batch Link Questions via test_questions junction table
          const junctionVals = [];
          const junctionPlaceholders = [];

          qInsertResult.rows.forEach((insertedRow, rIdx) => {
            const qDbId = insertedRow.id;
            const {
              marks,
              negative_marks: negativeMarks,
              question_number: questionNumber,
            } = validQRows[rIdx].qRow;
            const base = junctionVals.length;
            junctionVals.push(
              testDbId,
              qDbId,
              sectionDbId,
              questionNumber,
              marks,
              negativeMarks,
            );
            junctionPlaceholders.push(
              `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 4}, $${base + 5}, $${base + 6}, NOW())`,
            );
          });

          if (junctionPlaceholders.length > 0) {
            const batchJunctionSql = `
              INSERT INTO test_questions (test_id, question_id, section_id, question_number, order_index, marks, negative_marks, created_at)
              VALUES ${junctionPlaceholders.join(",\n")}
              ON CONFLICT DO NOTHING
            `;
            await client.query(batchJunctionSql, junctionVals);
          }

          await client.query(batchReleaseSql);
          result.questionsCreated += qInsertResult.rows.length;
        } catch (batchErr) {
          try {
            await client.query(batchRollbackSql);
          } catch (_) {
            void _;
          }
          logger.warn(
            `[FullTestImporter] Batch insertion failed for section "${section.name}", falling back to sequential insert:`,
            batchErr.message,
          );

          // Safe fallback: insert sequentially with savepoints if batch failed

          for (let vi = 0; vi < validQRows.length; vi++) {
            const { qRow, qi, originalQ } = validQRows[vi];
            const safeQi = String(qi ?? vi).replace(/[^0-9]/g, "");
            const qSavepoint = `q_fb_${safeQi}`;
            const qSavepointSql = `SAVEPOINT "${qSavepoint}"`;
            const qReleaseSql = `RELEASE SAVEPOINT "${qSavepoint}"`;
            const qRollbackSql = `ROLLBACK TO SAVEPOINT "${qSavepoint}"`;
            try {
              await client.query(qSavepointSql);
              const cols = await getTableColumns(client, "questions");
              const validCols = Object.keys(qRow).filter((c) => cols.has(c));
              const validVals = validCols.map((c) =>
                bindQuestionValue(c, qRow[c]),
              );
              const validPlaceholders = validCols.map((_, i) => `$${i + 1}`);
              const qSql = `
                INSERT INTO questions (${validCols.map((c) => `"${c}"`).join(", ")})
                VALUES (${validPlaceholders.join(", ")})
                RETURNING id
              `;
              const qResult = await client.query(qSql, validVals);
              const questionDbId = qResult.rows[0].id;

              await client.query(
                `INSERT INTO test_questions (test_id, question_id, section_id, question_number, order_index, marks, negative_marks, created_at)
                 VALUES ($1, $2, $3, $4, $4, $5, $6, NOW())
                 ON CONFLICT DO NOTHING`,
                [
                  testDbId,
                  questionDbId,
                  sectionDbId,
                  qRow.question_number,
                  qRow.marks,
                  qRow.negative_marks,
                ],
              );
              await client.query(qReleaseSql);
              result.questionsCreated++;
            } catch (qErr) {
              try {
                await client.query(qRollbackSql);
              } catch (_) {
                void _;
              }
              result.errors.push({
                questionId: originalQ.id || "unknown",
                sectionId: section.name || "unknown",
                message: qErr.message,
              });
              result.questionsSkipped++;
            }
          }
        }
      }

      // ── Update section question_count and total_marks
      if (!dryRun) {
        const countRes = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM test_questions WHERE test_id = $1 AND section_id = $2`,
          [testDbId, sectionDbId],
        );
        const actualCount = countRes.rows[0]?.cnt || 0;
        await client.query(
          `UPDATE test_sections
           SET question_count = $1, total_marks = $2, updated_at = NOW()
           WHERE id = $3`,
          [actualCount, section.maxMarks || 0, sectionDbId],
        );
      }
    }

    // ── 4b. Section hierarchy (second pass) ─────────────────────────────
    if (!dryRun && createdSections.length) {
      const byName = new Map(
        createdSections.map((entry) => [entry.name.toLowerCase(), entry]),
      );
      const resolveParentEntry = (raw) => {
        if (!raw) return null;
        const byNameRef =
          raw.parentName ?? raw.parent_name ?? raw.parentSection;
        if (byNameRef)
          return byName.get(String(byNameRef).toLowerCase()) || null;
        if (Number.isInteger(raw.parentIndex)) {
          return createdSections[raw.parentIndex] || null;
        }
        const pid = Number(raw.parentId ?? raw.parent_id);
        if (Number.isInteger(pid) && pid > 0) {
          return (
            createdSections.find((e) => e.dbId === pid) || {
              dbId: pid,
              name: null,
              raw: null,
            }
          );
        }
        return null;
      };
      const pathOfEntry = async (entry, seen = new Set()) => {
        if (!entry || seen.has(entry.dbId)) return entry?.name || "";
        seen.add(entry.dbId);
        const parent = resolveParentEntry(entry.raw);
        if (!parent) return entry.name;
        let parentPath = "";
        if (parent.name) {
          parentPath = await pathOfEntry(parent, seen);
        } else if (parent.dbId) {
          const found = await client.query(
            "SELECT name, path FROM test_sections WHERE id = $1",
            [parent.dbId],
          );
          parentPath = found.rows[0]?.path || found.rows[0]?.name || "";
        }
        return parentPath ? `${parentPath} / ${entry.name}` : entry.name;
      };
      for (const entry of createdSections) {
        const parent = resolveParentEntry(entry.raw);
        if (!parent || !parent.dbId || parent.dbId === entry.dbId) continue;
        const path = await pathOfEntry(entry);
        await client.query(
          `UPDATE test_sections SET parent_id = $1, path = $2, updated_at = NOW() WHERE id = $3`,
          [parent.dbId, path, entry.dbId],
        );
      }
    }
    // ── 5. Update test totals ──────────────────────────────────────────────

    if (!dryRun && (result.errors.length || result.questionsSkipped)) {
      if (strict || officialPaperId) {
        const error = new Error(
          "The paper was not imported because one or more questions could not be saved",
        );
        error.details = result.errors;
        throw error;
      }
      await client.query(
        "UPDATE tests SET status = 'draft', is_live = false WHERE id = $1",
        [testDbId],
      );
      result.warnings.push(
        "The paper remains a draft because some questions were skipped",
      );
    }
    if (!dryRun) {
      await client.query(
        `UPDATE tests
         SET total_questions = $1, total_marks = $2, updated_at = NOW()
         WHERE id = $3`,
        [result.questionsCreated, json.totalMarks || 0, testDbId],
      );
      if (officialPaperId) {
        await registerOfficialQuestionIdentities(client, {
          paperKey: officialPaperId,
          testId: testDbId,
          revision: result.revision,
          expectedQuestions: result.questionsCreated,
        });
      }
    }

    // ── 6. Log the import ──────────────────────────────────────────────────

    if (!dryRun) {
      const totalQuestionsInFile = (json.sections || []).reduce(
        (acc, sec) => acc + (sec.questions || []).length,
        0,
      );
      await client.query(
        `INSERT INTO import_logs (imported_by, source, file_name, total_records, imported, skipped, failed, errors, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
        [
          userId,
          "full-test-json",
          fileName,
          totalQuestionsInFile,
          result.questionsCreated,
          result.questionsSkipped,
          result.errors.length,
          JSON.stringify(result.errors.slice(0, 50)),
          JSON.stringify({
            testId: testDbId,
            importFingerprint,
            ...(officialPaperId
              ? {
                  officialPaperId,
                  officialRevision: result.revision,
                  previousTestId: result.previousTestId ?? null,
                }
              : {}),
            testTitle: result.testTitle,
            sectionsCreated: result.sectionsCreated,
            warnings: result.warnings,
          }),
        ],
      );
    }

    if (dryRun) {
      await client?.query("ROLLBACK");
    } else {
      await client.query("COMMIT");
    }
  } catch (err) {
    await client.query("ROLLBACK");
    result.errors.push({ message: err.message, stack: err.stack });
    throw err;
  } finally {
    client.release();
  }

  return result;
}

/**
 * Validates the schema of the uploaded JSON file against the expected schema of tests, sections, and questions.
 * @param {object|array} json - The parsed JSON test data (single test or array of tests)
 * @returns {object} - An object containing { extraFields, missingFields }
 */
export function validateJsonSchema(json) {
  const papers = Array.isArray(json)
    ? json
    : Array.isArray(json?.tests)
      ? json.tests
      : [json];

  const extraFields = { test: [], section: [], question: [] };
  const missingFields = { test: [], section: [], question: [] };

  // Core expected fields
  const expectedTest = [
    "title",
    "duration",
    "totalQuestions",
    "totalMarks",
    "examCategoryId",
    "examId",
    "stageId",
    "testSeriesId",
    "categoryId",
  ];
  const expectedSection = ["name", "subjectId", "questions"];

  const knownTestKeys = new Set([
    "passages",
    ...expectedTest,
    "id",
    "officialPaperId",
    "official_paper_id",
    "shortTitle",
    "short_title",
    "slug",
    "description",
    "thumbnail",
    "banner",
    "testType",
    "test_type",
    "itemType",
    "item_type",
    "status",
    "difficulty",
    "isPyq",
    "is_pyq",
    "pyqYear",
    "pyq_year",
    "year",
    "pyqShift",
    "pyq_shift",
    "isLive",
    "is_live",
    "isComingSoon",
    "is_coming_soon",
    "isFeatured",
    "is_featured",
    "isActive",
    "is_active",
    "isPro",
    "is_pro",
    "isFree",
    "is_free",
    "passingMarks",
    "passing_marks",
    "cutoffMarks",
    "cutoff_marks",
    "negativeMarking",
    "negative_marking",
    "negativeMarks",
    "negMarks",
    "marksPerQuestion",
    "marks_per_question",
    "questionLanguageMode",
    "question_language_mode",
    "languages",
    "tags",
    "category",
    "subCategory",
    "sub_category",
    "subcategory",
    "subCategoryId",
    "sub_category_id",
    "examCategoryId",
    "exam_category_id",
    "examId",
    "exam_id",
    "stageId",
    "stage_id",
    "testSeriesId",
    "test_series_id",
    "categoryId",
    "category_id",
    "scheduledAt",
    "scheduled_at",
    "startTime",
    "start_time",
    "endTime",
    "end_time",
    "windowTime",
    "window_time",
    "price",
    "discountPrice",
    "discount_price",
    "currency",
    "accessType",
    "access_type",
    "showCalculator",
    "showQuestionPalette",
    "showSectionPalette",
    "showTimer",
    "allowBookmark",
    "allowReportIssue",
    "timingConfig",
    "optionalSectionConfig",
    "attemptRules",
    "analysisConfig",
    "access",
    "availability",
    "seo",
    "proctoringEnabled",
    "cameraMonitoring",
    "tabSwitchLimit",
    "copyPasteDisabled",
    "adaptiveTest",
    "adaptiveAlgorithm",
    "certificateEnabled",
    "leaderboardEnabled",
    "shuffleQuestions",
    "shuffleOptions",
    "allowReview",
    "instructions",
    "version",
    "sections",
    "questions",
    "createdAt",
    "updatedAt",
    "createdBy",
    "updatedBy",
    "statistics",
    "resultPublished",
    "analysisPublished",
    "recommendedFor",
    "aiGenerated",
    "aiAlgorithm",
    "cameraProctoring",
  ]);

  const knownSectionKeys = new Set([
    ...expectedSection,
    "id",
    "order",
    "sectionOrder",
    "section_order",
    "displayOrder",
    "display_order",
    "questionCount",
    "question_count",
    "totalQuestions",
    "total_questions",
    "maxMarks",
    "max_marks",
    "totalMarks",
    "total_marks",
    "negativeMarking",
    "negative_marking",
    "negativeMarks",
    "negMarks",
    "marksPerQuestion",
    "marks_per_question",
    "duration",
    "timeLimit",
    "time_limit",
    "mandatory",
    "optional",
    "qualifying",
    "isQualifying",
    "is_qualifying",
    "allowNavigation",
    "allow_navigation",
    "isLocked",
    "is_locked",
    "shuffleQuestions",
    "shuffle_questions",
    "instructions",
    "description",
    "subjectId",
    "subject_id",
  ]);

  const knownQuestionKeys = new Set([
    "optionIds",
    "passageKey",
    "id",
    "questionType",
    "question_type",
    "type",
    "question",
    "questionText",
    "question_text",
    "options",
    "correctAnswer",
    "correct_answer",
    "correct_option_id",
    "correct_option",
    "correctOption",
    "solution",
    "solution_text",
    "solutionText",
    "explanation",
    "explanation_text",
    "explanationText",
    "difficulty",
    "speedTip",
    "speed_tip",
    "predictedWeight",
    "predicted_weight",
    "method",
    "trap",
    "targetSeconds",
    "target_seconds",
    "estimatedTime",
    "estimated_time",
    "marks",
    "marksPerQuestion",
    "marks_per_question",
    "negativeMarks",
    "negative_marks",
    "negativeMarking",
    "negative_marking",
    "negative",
    "negMarks",
    "languages",
    "examCategoryIds",
    "exam_category_ids",
    "examIds",
    "exam_ids",
    "stageIds",
    "stage_ids",
    "subjectId",
    "subject_id",
    "chapterId",
    "chapter_id",
    "topicId",
    "topic_id",
    "subtopicId",
    "subtopic_id",
    "conceptIds",
    "skillIds",
    "tags",
    "chapterIds",
    "topicIds",
    "subtopicIds",
    "aiGenerated",
    "source",
    "text",
    "options_bilingual",
    "solution_bilingual",
    "section",
    "status",
    "questionTextHi",
    "question_text_hi",
    "optionsHi",
    "options_hi",
    "explanationHi",
    "explanation_hi",
    "solutionHi",
    "solution_hi",
    "questionNumber",
    "question_number",
    "officialQuestionId",
    "official_question_id",
    "externalQuestionId",
    "external_question_id",
  ]);

  const isObject = (value) =>
    value && typeof value === "object" && !Array.isArray(value);
  const array = (value) => (Array.isArray(value) ? value : []);
  const collectUnknown = (row, known, output) => {
    for (const field of Object.keys(row)) {
      if (!known.has(field)) output.push(field);
    }
  };
  const collectMissing = (row, expected, output) => {
    for (const field of expected) {
      if (!(field in row)) output.push(field);
    }
  };

  for (const input of papers) {
    if (!isObject(input)) continue;
    const paper = normalizeImportTest(input);
    collectMissing(paper, expectedTest, missingFields.test);
    collectUnknown(paper, knownTestKeys, extraFields.test);

    for (const section of array(paper.sections)) {
      if (!isObject(section)) continue;
      collectMissing(section, expectedSection, missingFields.section);
      collectUnknown(section, knownSectionKeys, extraFields.section);
      for (const question of array(section.questions)) {
        if (!isObject(question)) continue;
        const { text, textHi, options, optionsHi } =
          getImportQuestionContent(question);
        if (!text && !textHi) {
          missingFields.question.push("question (or text)");
        }
        if (
          getQuestionResponseType(question) === "choice" &&
          !options?.length &&
          !optionsHi?.length
        ) {
          missingFields.question.push("options (or options_bilingual)");
        }
        if (getRawImportAnswer(question) === null) {
          missingFields.question.push("correctAnswer (or correct_option_id)");
        }
        collectUnknown(question, knownQuestionKeys, extraFields.question);
      }
    }
  }

  const uniqueFields = (group) =>
    Object.fromEntries(
      Object.entries(group).map(([level, fields]) => [
        level,
        [...new Set(fields)],
      ]),
    );
  return {
    extraFields: uniqueFields(extraFields),
    missingFields: uniqueFields(missingFields),
  };
}
