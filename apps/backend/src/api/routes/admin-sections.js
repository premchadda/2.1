import express from "express";
import {
  pool,
  ensureTestSectionsSchema,
  dbHelpers,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { buildScopedSections } from "../../shared/utils/sectionScope.js";
import {
  SECTION_COMPONENT_LEVELS,
  buildSectionTree,
  createsSectionCycle,
  joinSectionPath,
  sectionScopeMismatch,
} from "../../shared/utils/sectionHierarchy.js";
import logger from "../../infrastructure/logger/logger.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const invalidateSectionCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("admin-sections"),
    invalidateResponseCache("admin-sections-list"),
    invalidateResponseCache("admin-sections-batch"),
    invalidateResponseCache("admin-sections-for-test"),
    invalidateResponseCache("admin-section-aliases"),
  ]);
};

const hasExamCategoryIdColumn = async () => {
  if (typeof dbHelpers?.columnExists !== "function") return false;
  try {
    return await dbHelpers.columnExists("test_sections", "exam_category_id");
  } catch {
    return false;
  }
};

const router = express.Router();

// NOTE: No router-level protect/admin here — this router is mounted inside
// the canonical admin chain (admin.js), which already applies
// normalizeFields -> restrictAdminOrigin -> validateAdminApiKey -> protect ->
// admin -> CSRF -> permissions -> audit upstream. Every route below also
// carries its own explicit protect + admin, so the router stays protected
// even if ever mounted elsewhere. Do NOT re-add router.use(protect/admin).

let schemaEnsured = false;
let schemaEnsuringPromise = null;

const ensureSchema = async () => {
  if (schemaEnsured) return;
  if (!schemaEnsuringPromise) {
    schemaEnsuringPromise = (async () => {
      try {
        await ensureTestSectionsSchema();

        await pool
          .query(
            `
          ALTER TABLE test_sections
            ADD COLUMN IF NOT EXISTS test_id INTEGER REFERENCES tests(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS test_series_id INTEGER REFERENCES test_series(id) ON DELETE CASCADE,
            ADD COLUMN IF NOT EXISTS stage_id INTEGER REFERENCES stages(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS exam_category_id INTEGER REFERENCES exam_categories(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS marks_per_question NUMERIC(5,2) DEFAULT 2,
            ADD COLUMN IF NOT EXISTS negative_marks NUMERIC(5,2) DEFAULT 0.5,
            ADD COLUMN IF NOT EXISTS time_limit INTEGER DEFAULT 900,
            ADD COLUMN IF NOT EXISTS is_locked BOOLEAN DEFAULT false,
            ADD COLUMN IF NOT EXISTS instructions TEXT,
            ADD COLUMN IF NOT EXISTS difficulty VARCHAR(20) DEFAULT 'medium',
            ADD COLUMN IF NOT EXISTS shuffle_questions BOOLEAN DEFAULT false,
            ADD COLUMN IF NOT EXISTS shuffle_options BOOLEAN DEFAULT false,
            ADD COLUMN IF NOT EXISTS expected_questions INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS total_marks NUMERIC(7,2) DEFAULT 0,
            ADD COLUMN IF NOT EXISTS exam_stage VARCHAR(50),
            ADD COLUMN IF NOT EXISTS paper VARCHAR(100),
            ADD COLUMN IF NOT EXISTS session VARCHAR(100),
            ADD COLUMN IF NOT EXISTS section_code VARCHAR(50),
            ADD COLUMN IF NOT EXISTS is_qualifying BOOLEAN DEFAULT false,
            ADD COLUMN IF NOT EXISTS exam_alias VARCHAR(150)
        `,
          )
          .catch(() => {});

        await pool.query(`
          CREATE TABLE IF NOT EXISTS section_aliases (
            id SERIAL PRIMARY KEY,
            canonical_name VARCHAR(150) NOT NULL,
            alias_name VARCHAR(150) NOT NULL UNIQUE
          )
        `);

        const aliases = [
          [
            "General Intelligence & Reasoning",
            "General Intelligence & Reasoning",
          ],
          [
            "General Intelligence & Reasoning",
            "Reasoning & General Intelligence",
          ],
          [
            "General Intelligence & Reasoning",
            "Reasoning Ability & Problem Solving",
          ],
          ["General Intelligence & Reasoning", "Logical Reasoning"],
          ["General Awareness", "General Awareness"],
          ["General Awareness", "General Knowledge & General Awareness"],
          ["General Awareness", "General Awareness & Current Affairs"],
          ["Quantitative Aptitude", "Quantitative Aptitude"],
          ["Quantitative Aptitude", "Mathematics"],
          ["Quantitative Aptitude", "Mathematical Abilities"],
          ["Quantitative Aptitude", "Numerical & Mathematical Ability"],
          ["Quantitative Aptitude", "Elementary Mathematics"],
          ["Quantitative Aptitude", "Arithmetic"],
          ["English Language & Comprehension", "English"],
          ["English Language & Comprehension", "English Comprehension"],
          ["English Language & Comprehension", "English Language"],
          [
            "English Language & Comprehension",
            "English Language & Comprehension",
          ],
          ["English Language & Comprehension", "English / Hindi"],
          ["General Science", "General Science"],
          ["General Science", "Basic Science & Engineering"],
          ["Computer Knowledge Test", "Computer Knowledge Test"],
          ["Statistics", "Statistics"],
          [
            "General Engineering",
            "General Engineering (Civil/Electrical/Mechanical)",
          ],
          ["Trade Specific", "Trade Specific (as per trade)"],
          ["Data Entry Speed Test", "Data Entry Speed Test (DEST)"],
        ];

        // Single batch INSERT for aliases
        const canonList = aliases.map((a) => a[0]);
        const aliasList = aliases.map((a) => a[1]);
        await pool
          .query(
            `INSERT INTO section_aliases (canonical_name, alias_name)
           SELECT * FROM UNNEST($1::text[], $2::text[])
           ON CONFLICT (alias_name) DO UPDATE SET canonical_name = EXCLUDED.canonical_name`,
            [canonList, aliasList],
          )
          .catch(() => {});
        invalidateAliasCache();

        schemaEnsured = true;
      } catch (error) {
        logger.warn("[Sections] Schema ensure deferred:", error.message);
      } finally {
        schemaEnsuringPromise = null;
      }
    })();
  }
  return schemaEnsuringPromise;
};

// Initialize schema in background after database pool warms up
setTimeout(() => {
  ensureSchema().catch(() => {});
}, 3000);

const VALID_DIFFICULTIES = ["easy", "medium", "hard"];

let sectionAliasCache = null;
let sectionAliasCacheAt = 0;
const ALIAS_CACHE_TTL_MS = 60_000;

async function loadSectionAliases() {
  const now = Date.now();
  if (sectionAliasCache && now - sectionAliasCacheAt < ALIAS_CACHE_TTL_MS) {
    return sectionAliasCache;
  }
  try {
    const { rows } = await pool.query(
      `SELECT canonical_name, alias_name FROM section_aliases ORDER BY canonical_name`,
    );
    const map = {};
    for (const row of rows) {
      map[row.alias_name.toLowerCase()] = row.canonical_name;
    }
    sectionAliasCache = map;
    sectionAliasCacheAt = now;
    return map;
  } catch {
    return {};
  }
}

async function resolveCanonical(alias) {
  const map = await loadSectionAliases();
  return map[(alias || "").toLowerCase()] || alias;
}

function invalidateAliasCache() {
  sectionAliasCache = null;
}

function validateSectionInput(body, isUpdate = false) {
  const errors = [];
  const { name, difficulty, time_limit, marks_per_question, negative_marks } =
    body;

  if (!isUpdate) {
    if (!name || !String(name).trim()) errors.push("name is required");
  } else if (name !== undefined && !String(name).trim()) {
    errors.push("name cannot be empty");
  }

  if (difficulty !== undefined && !VALID_DIFFICULTIES.includes(difficulty)) {
    errors.push(`difficulty must be one of: ${VALID_DIFFICULTIES.join(", ")}`);
  }

  if (time_limit !== undefined && time_limit !== null) {
    const tl = Number(time_limit);
    if (isNaN(tl) || tl < 0)
      errors.push("time_limit must be a non-negative number");
  }

  if (marks_per_question !== undefined && marks_per_question !== null) {
    const mpq = Number(marks_per_question);
    if (isNaN(mpq) || mpq < 0)
      errors.push("marks_per_question must be a non-negative number");
  }

  if (negative_marks !== undefined && negative_marks !== null) {
    const nm = Number(negative_marks);
    if (isNaN(nm) || nm < 0)
      errors.push("negative_marks must be a non-negative number");
    if (marks_per_question !== undefined && nm > Number(marks_per_question)) {
      errors.push("negative_marks cannot exceed marks_per_question");
    }
  }

  const componentLevel = body.component_level ?? body.componentLevel;
  if (
    componentLevel !== undefined &&
    componentLevel !== null &&
    componentLevel !== "" &&
    !SECTION_COMPONENT_LEVELS.includes(String(componentLevel))
  ) {
    errors.push(
      `component_level must be one of: ${SECTION_COMPONENT_LEVELS.join(", ")}`,
    );
  }

  return errors;
}

const parseHierarchyId = (value) => {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

// Validates parent scope, prevents cycles and returns the parent path.
async function resolveSectionHierarchy(body, currentId = null) {
  const parentRaw = body.parent_id ?? body.parentId;
  const parentId = parseHierarchyId(parentRaw);
  if (parentId === undefined) return {};

  const scope = {
    test_id: parseHierarchyId(body.test_id ?? body.testId),
    test_series_id: parseHierarchyId(body.test_series_id ?? body.testSeriesId),
    stage_id: parseHierarchyId(body.stage_id ?? body.stageId),
  };

  if (parentId === null) {
    return {
      parent_id: null,
      ...(body.name ? { path: String(body.name) } : {}),
    };
  }

  const { rows } = await pool.query(
    `WITH RECURSIVE ancestors AS (
       SELECT id, parent_id, name, test_id, test_series_id, stage_id
       FROM test_sections WHERE id = $1
       UNION ALL
       SELECT s.id, s.parent_id, s.name, s.test_id, s.test_series_id, s.stage_id
       FROM test_sections s
       JOIN ancestors a ON s.id = a.parent_id
     )
     SELECT id, name, test_id, test_series_id, stage_id FROM ancestors`,
    [parentId],
  );
  if (!rows.length) {
    throw Object.assign(new Error("Parent section not found"), {
      status: 400,
    });
  }
  if (createsSectionCycle(rows, currentId)) {
    throw Object.assign(new Error("Section hierarchy cannot contain a cycle"), {
      status: 400,
    });
  }
  const parent = rows[0];
  if (sectionScopeMismatch(parent, scope)) {
    throw Object.assign(
      new Error(
        "Parent section must belong to the same test, series and stage",
      ),
      { status: 400 },
    );
  }

  const parentPath = joinSectionPath(rows);
  return {
    parent_id: parentId,
    ...(body.name
      ? { path: [parentPath, String(body.name)].filter(Boolean).join(" / ") }
      : {}),
  };
}

// Recomputes the denormalized path of every section in one scope.
async function refreshSectionPaths(scope = {}) {
  const params = [];
  const where = [];
  for (const field of ["test_id", "test_series_id", "stage_id"]) {
    const value = scope[field];
    if (value === undefined || value === null) {
      where.push(`${field} IS NULL`);
    } else {
      params.push(value);
      where.push(`${field} = $${params.length}`);
    }
  }
  await pool.query(
    `WITH RECURSIVE tree AS (
       SELECT id, name::text AS computed_path
       FROM test_sections
       WHERE parent_id IS NULL AND ${where.join(" AND ")}
       UNION ALL
       SELECT s.id, t.computed_path || ' / ' || s.name
       FROM test_sections s
       JOIN tree t ON s.parent_id = t.id
     )
     UPDATE test_sections ts
     SET path = tree.computed_path
     FROM tree
     WHERE ts.id = tree.id AND ts.path IS DISTINCT FROM tree.computed_path`,
    params,
  );
}

async function resolveSectionIds(body) {
  const result = { ...body };
  const resolveId = async (table, value) => {
    if (value === null || value === "") return null;
    if (!value) return null;
    if (/^\d+$/.test(String(value))) return Number(value);
    // NOTE (2nd-order injection): `table` is always one of the literal names at
    // the call sites below — it never comes from the request. pg has no
    // identifier parameterisation, so keeping this literal-only is what makes
    // the interpolation safe. Do not pass request input here.
    const { rows } = await pool.query(
      `SELECT id FROM "${table}" WHERE public_id = $1 LIMIT 1`,
      [value],
    );
    return rows[0]?.id || null;
  };
  if (result.test_series_id !== undefined) {
    result.test_series_id =
      result.test_series_id === null || result.test_series_id === ""
        ? null
        : ((await resolveId("test_series", result.test_series_id)) ??
          result.test_series_id);
  }
  if (result.stage_id !== undefined) {
    result.stage_id =
      result.stage_id === null || result.stage_id === ""
        ? null
        : ((await resolveId("stages", result.stage_id)) ?? result.stage_id);
  }
  if (result.test_id !== undefined) {
    result.test_id =
      result.test_id === null || result.test_id === ""
        ? null
        : ((await resolveId("tests", result.test_id)) ?? result.test_id);
  }
  if (result.category_id !== undefined) {
    result.category_id =
      result.category_id === null || result.category_id === ""
        ? null
        : /^\d+$/.test(String(result.category_id))
          ? Number(result.category_id)
          : result.category_id;
  }
  const rawExamCat =
    result.exam_category_id !== undefined
      ? result.exam_category_id
      : result.examCategoryId;
  if (rawExamCat !== undefined) {
    if (rawExamCat === null || rawExamCat === "") {
      result.exam_category_id = null;
    } else if (/^\d+$/.test(String(rawExamCat))) {
      result.exam_category_id = Number(rawExamCat);
    } else {
      const { rows } = await pool.query(
        `SELECT id FROM exam_categories WHERE category_id = $1 OR slug = $1 LIMIT 1`,
        [String(rawExamCat)],
      );
      result.exam_category_id = rows[0]?.id ?? null;
    }
  }
  return result;
}

// GET /batch — fetch all sections-related data in one request (reduces connection pressure)
router.get(
  "/batch",
  protect,
  admin,
  responseCache("admin-sections-batch", 60),
  async (req, res) => {
    try {
      const batchData = await Promise.allSettled([
        dbHelpers.find("testCategories"),
        dbHelpers.find("tests"),
        dbHelpers.find("testSeries"),
        dbHelpers.find("stages"),
        dbHelpers.find("examCategories"),
        dbHelpers.find("exams"),
      ]).then((results) => ({
        categories: results[0].status === "fulfilled" ? results[0].value : [],
        tests: results[1].status === "fulfilled" ? results[1].value : [],
        series: results[2].status === "fulfilled" ? results[2].value : [],
        stages: results[3].status === "fulfilled" ? results[3].value : [],
        examCategories:
          results[4].status === "fulfilled" ? results[4].value : [],
        exams: results[5].status === "fulfilled" ? results[5].value : [],
      }));

      res.json({ success: true, data: batchData });
    } catch (error) {
      logger.error("[Sections] Batch error:", error);
      res
        .status(500)
        .json({ success: false, message: "Internal server error" });
    }
  },
);

// GET / — list sections (supports scope, testId, testSeriesId, stageId filters)
router.get(
  "/",
  protect,
  admin,
  responseCache("admin-sections", 60),
  async (req, res) => {
    try {
      // testId/testSeriesId/stageId are reassigned below after public-id resolution,
      // so only the read-only half of the destructuring is const.
      let { testId, testSeriesId, stageId } = req.query;
      const { scope, onlyLinked } = req.query;
      const rawExamCategoryId =
        req.query.examCategoryId ?? req.query.exam_category_id;
      const includeExamCategoryId = await hasExamCategoryIdColumn();

      // Resolve public_ids (like ser_xxx, stg_xxx, tst_xxx) to numeric ids
      const resolveId = async (table, value) => {
        if (!value) return null;
        if (/^\d+$/.test(value)) return Number(value);
        const { rows } = await pool.query(
          `SELECT id FROM "${table}" WHERE public_id = $1 LIMIT 1`,
          [value],
        );
        return rows[0]?.id || null;
      };

      if (testId) testId = await resolveId("tests", testId);
      if (testSeriesId)
        testSeriesId = await resolveId("test_series", testSeriesId);
      if (stageId) stageId = await resolveId("stages", stageId);

      // Optimized CTEs: aggregate question counts and linked exams using fast set operations
      let query = `
      WITH deduped AS (
        SELECT ts.*,
               ROW_NUMBER() OVER (
                 PARTITION BY LOWER(name), COALESCE(test_id, 0), COALESCE(test_series_id, 0), COALESCE(stage_id, 0)
                 ORDER BY id
               ) as rn
        FROM test_sections ts
      ),
      section_aliases_agg AS (
        SELECT canonical_name, string_agg(alias_name, ', ') as aliases_list
        FROM section_aliases
        GROUP BY canonical_name
      ),
      raw_question_counts AS (
        SELECT q.section, COUNT(*)::int as cnt
        FROM questions q
        WHERE q.is_active = true AND q.section IS NOT NULL
          ${testId ? "AND q.test_id = $1" : ""}
        GROUP BY q.section
      ),
      question_counts AS (
        SELECT
          COALESCE(sa.canonical_name, rqc.section) as resolved_name,
          SUM(rqc.cnt)::int as cnt
        FROM raw_question_counts rqc
        LEFT JOIN section_aliases sa ON LOWER(sa.alias_name) = LOWER(rqc.section)
        GROUP BY COALESCE(sa.canonical_name, rqc.section)
      ),
      linked_exams_agg AS (
        SELECT
          COALESCE(sa2.canonical_name, ts2.name) as resolved_name,
          string_agg(DISTINCT COALESCE(e.title, tsr.title, t.title), ', ') as linked_exams
        FROM test_sections ts2
        LEFT JOIN section_aliases sa2 ON LOWER(sa2.alias_name) = LOWER(ts2.name)
        LEFT JOIN test_series tsr ON ts2.test_series_id = tsr.id
        LEFT JOIN tests t ON ts2.test_id = t.id
        LEFT JOIN exams e ON e.id = COALESCE(tsr.exam_id, t.exam_id)
        WHERE (ts2.test_id IS NOT NULL OR ts2.test_series_id IS NOT NULL)
        GROUP BY COALESCE(sa2.canonical_name, ts2.name)
      )
      SELECT d.*,
             tc.name as category_name,
             tc.slug as category_slug,
             ${includeExamCategoryId ? "ec.label as exam_category_name, ec.slug as exam_category_slug," : ""}
             t.title as test_title,
             tsr.title as test_series_title,
             st.name as stage_name,
             COALESCE(qc.cnt, 0) as question_count,
             saa.aliases_list,
             lea.linked_exams
      FROM deduped d
      LEFT JOIN test_categories tc ON d.category_id = tc.id
      ${includeExamCategoryId ? "LEFT JOIN exam_categories ec ON d.exam_category_id = ec.id" : ""}
      LEFT JOIN tests t ON d.test_id = t.id
      LEFT JOIN test_series tsr ON d.test_series_id = tsr.id
      LEFT JOIN stages st ON d.stage_id = st.id
      LEFT JOIN question_counts qc ON qc.resolved_name = d.name
      LEFT JOIN section_aliases_agg saa ON saa.canonical_name = d.name
      LEFT JOIN linked_exams_agg lea ON lea.resolved_name = d.name
    `;

      const params = [];
      const where = ["d.rn = 1"];
      const pushParam = (value) => {
        params.push(value);
        return `$${params.length}`;
      };

      if (testId) {
        where.push(`d.test_id = ${pushParam(testId)}`);
      }
      if (includeExamCategoryId && rawExamCategoryId) {
        if (/^\d+$/.test(String(rawExamCategoryId))) {
          where.push(
            `d.exam_category_id = ${pushParam(Number(rawExamCategoryId))}`,
          );
        } else {
          where.push(
            `d.exam_category_id IN (SELECT id FROM exam_categories WHERE category_id = ${pushParam(String(rawExamCategoryId))} OR slug = ${pushParam(String(rawExamCategoryId))})`,
          );
        }
      }

      const seriesStageConditions = [];
      if (testSeriesId && stageId) {
        seriesStageConditions.push(
          `(d.test_series_id = ${pushParam(testSeriesId)} AND (d.stage_id = ${pushParam(stageId)} OR d.stage_id IS NULL))`,
        );
      } else if (testSeriesId) {
        seriesStageConditions.push(
          `d.test_series_id = ${pushParam(testSeriesId)}`,
        );
      } else if (stageId) {
        seriesStageConditions.push(`d.stage_id = ${pushParam(stageId)}`);
      }

      if (scope === "templates") {
        where.push(...seriesStageConditions);
        where.push(
          "(d.test_id IS NULL AND d.test_series_id IS NULL AND d.stage_id IS NULL)",
        );
      } else if (scope === "linking") {
        if (seriesStageConditions.length > 0) {
          where.push(
            `(d.test_id IS NULL AND ((${seriesStageConditions.join(" AND ")}) OR (d.test_series_id IS NULL AND d.stage_id IS NULL)))`,
          );
        } else {
          where.push(
            "(d.test_id IS NULL AND ((d.test_series_id IS NOT NULL OR d.stage_id IS NOT NULL) OR (d.test_series_id IS NULL AND d.stage_id IS NULL)))",
          );
        }
      } else {
        where.push(...seriesStageConditions);
        if (onlyLinked === "true") {
          where.push(
            "(d.test_series_id IS NOT NULL OR d.stage_id IS NOT NULL OR d.test_id IS NOT NULL)",
          );
        }
      }

      if (where.length) {
        query += ` WHERE ${where.join(" AND ")}`;
      }

      query += ` ORDER BY d.test_series_id NULLS FIRST, d.stage_id NULLS FIRST, d.display_order, d.id`;

      const { rows } = await pool.query(query, params);
      res.json({ success: true, data: rows });
    } catch (error) {
      logger.error("[Sections] Get error:", error);
      res
        .status(500)
        .json({ success: false, message: "Internal server error" });
    }
  },
);

// GET /for-test — resolve sections for a test via fallback chain
// MUST be before /:id to avoid being caught by the param route
router.get("/for-test", protect, admin, async (req, res) => {
  try {
    let { testId, testSeriesId, stageId } = req.query;

    // Resolve public_ids to numeric ids
    const resolveId = async (table, value) => {
      if (!value) return null;
      if (/^\d+$/.test(value)) return Number(value);
      const { rows } = await pool.query(
        `SELECT id FROM "${table}" WHERE public_id = $1 LIMIT 1`,
        [value],
      );
      return rows[0]?.id || null;
    };

    if (testId) testId = await resolveId("tests", testId);
    if (testSeriesId)
      testSeriesId = await resolveId("test_series", testSeriesId);
    if (stageId) stageId = await resolveId("stages", stageId);

    let seriesId = testSeriesId ? Number(testSeriesId) : null;
    let stage = stageId ? Number(stageId) : null;
    if (testId && (!seriesId || !stage)) {
      const { rows } = await pool.query(
        "SELECT series_id, stage_id FROM tests WHERE id = $1",
        [testId],
      );
      if (rows[0]) {
        if (!seriesId) seriesId = rows[0].series_id || null;
        if (!stage) stage = rows[0].stage_id || null;
      }
    }

    // Resolved as ONE alias-aware, de-duplicated set.
    //
    // Tiers, highest priority first:
    //   1) sections already owned by this test
    //   2) series + stage template sections
    //   3) fully unlinked template pool (the fallback library)
    //
    // De-duplication is by CANONICAL name via section_aliases, so both exact
    // repeats and alias variants ("Logical Reasoning" /
    // "English Language" vs their canonical names) collapse into one row.
    // The old implementation concatenated the three tiers verbatim, which
    // surfaced every duplicate row in the unlinked pool — 267 rows for a test
    // with 1 section. GET /admin/sections already de-dupes this way; this
    // endpoint now matches it.
    const { rows: ranked } = await pool.query(
      `WITH scoped AS (
         SELECT ts.*, 'test'::text AS source, 0 AS src_prio
           FROM test_sections ts
          WHERE ts.test_id = $1
         UNION ALL
         SELECT ts.*, 'series_stage'::text AS source, 1 AS src_prio
           FROM test_sections ts
          WHERE ts.test_series_id = $2
            AND ts.test_id IS NULL
            AND (ts.stage_id = $3 OR ts.stage_id IS NULL)
         UNION ALL
         SELECT ts.*, 'default'::text AS source, 2 AS src_prio
           FROM test_sections ts
          WHERE ts.test_id IS NULL AND ts.test_series_id IS NULL AND ts.stage_id IS NULL
       ),
       keyed AS (
         SELECT s.*,
                COALESCE(sa.canonical_name, LOWER(s.name)) AS canonical_key
           FROM scoped s
           LEFT JOIN section_aliases sa
             ON LOWER(sa.alias_name) = LOWER(s.name)
            AND COALESCE(sa.is_active, true) = true
       )
       SELECT k.*,
              ROW_NUMBER() OVER (
                PARTITION BY k.canonical_key ORDER BY k.src_prio, k.id
              ) AS rn
         FROM keyed k`,
      [testId, seriesId, stage],
    );

    const scoped = buildScopedSections(ranked);

    res.json({ success: true, data: scoped });
  } catch (error) {
    logger.error("[Sections] for-test error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// POST /preset — apply a preset section scheme
// MUST be before /:id to avoid being caught by the param route
router.post("/preset", protect, admin, async (req, res) => {
  const runTx =
    typeof dbHelpers?.withTransaction === "function"
      ? dbHelpers.withTransaction.bind(dbHelpers)
      : async (cb) => {
          const client = await pool.connect();
          try {
            await client.query("BEGIN");
            const out = await cb(client);
            await client.query("COMMIT");
            return out;
          } catch (err) {
            await client.query("ROLLBACK");
            throw err;
          } finally {
            client.release();
          }
        };

  try {
    // Reassigned below once public ids are resolved to numeric ids.
    let testId = req.body?.test_id ?? req.body?.testId;
    let testSeriesId = req.body?.test_series_id ?? req.body?.testSeriesId;
    let stageId = req.body?.stage_id ?? req.body?.stageId;
    const rawExamCategoryId =
      req.body?.exam_category_id ?? req.body?.examCategoryId;
    const { sections: presetSections } = req.body || {};

    const resolveId = async (table, value) => {
      if (!value) return null;
      if (/^\d+$/.test(String(value))) return Number(value);
      const { rows } = await pool.query(
        `SELECT id FROM "${table}" WHERE public_id = $1 LIMIT 1`,
        [value],
      );
      return rows[0]?.id || null;
    };

    if (testId) {
      const resolved = await resolveId("tests", testId);
      if (resolved !== null) testId = resolved;
    }
    if (testSeriesId) {
      const resolved = await resolveId("test_series", testSeriesId);
      if (resolved !== null) testSeriesId = resolved;
    }
    if (stageId) {
      const resolved = await resolveId("stages", stageId);
      if (resolved !== null) stageId = resolved;
    }

    let resolvedExamCategoryId = null;
    const includeExamCategoryId = await hasExamCategoryIdColumn();
    if (
      includeExamCategoryId &&
      rawExamCategoryId !== undefined &&
      rawExamCategoryId !== null &&
      rawExamCategoryId !== ""
    ) {
      if (/^\d+$/.test(String(rawExamCategoryId))) {
        resolvedExamCategoryId = Number(rawExamCategoryId);
      } else {
        const { rows } = await pool.query(
          "SELECT id FROM exam_categories WHERE category_id = $1 OR slug = $1 LIMIT 1",
          [String(rawExamCategoryId)],
        );
        resolvedExamCategoryId = rows[0]?.id ?? null;
      }
    }

    if (!Array.isArray(presetSections) || presetSections.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "sections array required" });
    }
    if (!testId && !(testSeriesId && stageId)) {
      return res.status(400).json({
        success: false,
        message: "Either testId or (testSeriesId + stageId) is required",
      });
    }

    const results = await runTx(async (client) => {
      const out = { linked: [], created: [], skipped: [] };

      for (const section of presetSections) {
        const { name: alias } = section;
        if (!alias) continue;

        const canonicalName = await resolveCanonical(alias);
        const examAlias = alias !== canonicalName ? alias : null;

        if (testId) {
          // Only match sections already owned by THIS test — never steal or
          // mutate another test's section or a shared template row.
          const { rows: ownedRows } = await client.query(
            `SELECT id, test_id FROM test_sections
             WHERE LOWER(name) = LOWER($1) AND test_id = $2
             ORDER BY id LIMIT 1`,
            [canonicalName, testId],
          );
          if (ownedRows[0]) {
            out.skipped.push({
              id: ownedRows[0].id,
              name: canonicalName,
              alias: examAlias,
              reason: "already linked",
            });
            continue;
          }

          // Clone defaults from an unowned template if available without mutating it.
          const { rows: templateRows } = await client.query(
            `SELECT description, duration, passing_marks, display_order,
                    marks_per_question, negative_marks, time_limit, instructions,
                    difficulty, shuffle_questions, shuffle_options,
                    expected_questions, total_marks, exam_stage, paper, session,
                    section_code, is_qualifying${includeExamCategoryId ? ", exam_category_id" : ""}
             FROM test_sections
             WHERE LOWER(name) = LOWER($1) AND test_id IS NULL
             ORDER BY test_series_id NULLS FIRST, stage_id NULLS FIRST, id
             LIMIT 1`,
            [canonicalName],
          );
          const tpl = templateRows[0] || {};
          const insertCols = [
            "name",
            "exam_alias",
            "test_id",
            "test_series_id",
            "stage_id",
            ...(includeExamCategoryId ? ["exam_category_id"] : []),
            "description",
            "duration",
            "passing_marks",
            "is_active",
            "display_order",
            "marks_per_question",
            "negative_marks",
            "time_limit",
            "is_locked",
            "instructions",
            "difficulty",
            "shuffle_questions",
            "shuffle_options",
            "expected_questions",
            "total_marks",
            "exam_stage",
            "paper",
            "session",
            "section_code",
            "is_qualifying",
          ];
          const insertVals = [
            canonicalName,
            examAlias,
            testId,
            testSeriesId || null,
            stageId || null,
            ...(includeExamCategoryId
              ? [
                  section.exam_category_id ??
                    resolvedExamCategoryId ??
                    tpl.exam_category_id ??
                    null,
                ]
              : []),
            section.description ?? tpl.description ?? "",
            section.duration ?? tpl.duration ?? 15,
            section.passing_marks ?? tpl.passing_marks ?? 0,
            true,
            section.display_order ?? tpl.display_order ?? 0,
            section.marks_per_question ?? tpl.marks_per_question ?? 2,
            section.negative_marks ?? tpl.negative_marks ?? 0.5,
            section.time_limit ?? tpl.time_limit ?? 900,
            false,
            section.instructions ?? tpl.instructions ?? "",
            tpl.difficulty || "medium",
            tpl.shuffle_questions || false,
            tpl.shuffle_options || false,
            section.expected_questions ?? tpl.expected_questions ?? 0,
            section.total_marks ?? tpl.total_marks ?? 0,
            section.exam_stage ?? tpl.exam_stage ?? null,
            section.paper ?? tpl.paper ?? null,
            section.session ?? tpl.session ?? null,
            section.section_code ?? tpl.section_code ?? null,
            section.is_qualifying ?? tpl.is_qualifying ?? false,
          ];
          const placeholders = insertVals.map((_, i) => `$${i + 1}`).join(", ");
          const { rows: cloned } = await client.query(
            `INSERT INTO test_sections (${insertCols.join(", ")})
             VALUES (${placeholders})
             RETURNING id, name, exam_alias`,
            insertVals,
          );
          out.created.push({
            id: cloned[0].id,
            name: canonicalName,
            alias: examAlias,
          });
          continue;
        }

        const { rows: existingScope } = await client.query(
          `SELECT id, test_id FROM test_sections
           WHERE LOWER(name) = LOWER($1)
             AND test_id IS NULL
             AND test_series_id = $2
             AND stage_id = $3
           ORDER BY id LIMIT 1`,
          [canonicalName, testSeriesId, stageId],
        );
        if (existingScope[0]) {
          out.skipped.push({
            id: existingScope[0].id,
            name: canonicalName,
            alias: examAlias,
            reason: "already in scope",
          });
          continue;
        }

        const insertCols = [
          "name",
          "exam_alias",
          "test_id",
          "test_series_id",
          "stage_id",
          ...(includeExamCategoryId ? ["exam_category_id"] : []),
          "description",
          "duration",
          "passing_marks",
          "is_active",
          "display_order",
          "marks_per_question",
          "negative_marks",
          "time_limit",
          "is_locked",
          "instructions",
          "difficulty",
          "shuffle_questions",
          "shuffle_options",
          "expected_questions",
          "total_marks",
          "exam_stage",
          "paper",
          "session",
          "section_code",
          "is_qualifying",
        ];
        const insertVals = [
          canonicalName,
          examAlias,
          null,
          testSeriesId || null,
          stageId || null,
          ...(includeExamCategoryId
            ? [section.exam_category_id ?? resolvedExamCategoryId ?? null]
            : []),
          section.description || "",
          section.duration || 15,
          section.passing_marks || 0,
          true,
          section.display_order || 0,
          section.marks_per_question ?? 2,
          section.negative_marks ?? 0.5,
          section.time_limit ?? 900,
          false,
          section.instructions || "",
          "medium",
          false,
          false,
          section.expected_questions ?? 0,
          section.total_marks ?? 0,
          section.exam_stage || null,
          section.paper || null,
          section.session || null,
          section.section_code || null,
          section.is_qualifying || false,
        ];
        const placeholders = insertVals.map((_, i) => `$${i + 1}`).join(", ");
        const { rows: inserted } = await client.query(
          `INSERT INTO test_sections (${insertCols.join(", ")})
           VALUES (${placeholders})
           RETURNING id, name, exam_alias`,
          insertVals,
        );
        out.created.push({
          id: inserted[0].id,
          name: canonicalName,
          alias: examAlias,
        });
      }

      return out;
    });

    await invalidateSectionCaches();
    res.json({ success: true, data: results });
  } catch (error) {
    logger.error("[Sections] Apply preset error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// POST /dedup — remove duplicate sections, keeping the oldest (lowest id) of each name+scope group
// Also removes logical duplicates of the 10 canonical template names
router.post("/dedup", protect, admin, async (req, res) => {
  try {
    // Canonical template names (lowercase)
    const CANONICAL = new Set([
      "general intelligence & reasoning",
      "general awareness",
      "english language & comprehension",
      "quantitative aptitude",
      "general science",
      "computer knowledge test",
      "statistics",
      "general engineering",
      "trade specific",
      "data entry speed test",
    ]);

    // Fetch all sections
    const { rows: allSections } = await pool.query(`
      SELECT id, LOWER(name) as name_lower, test_id, test_series_id, stage_id
      FROM test_sections
      ORDER BY id
    `);

    // 1. Group exact name + scope duplicates
    const exactGroups = {};
    for (const sec of allSections) {
      const scopeKey = `${sec.test_id || 0}_${sec.test_series_id || 0}_${sec.stage_id || 0}`;
      const nameKey = String(sec.name_lower || "").trim();
      const key = `${scopeKey}::${nameKey}`;
      if (!exactGroups[key]) exactGroups[key] = [];
      exactGroups[key].push(sec.id);
    }

    // 2. Group logical template duplicates
    const aliasMap = await loadSectionAliases();
    const templates = allSections.filter(
      (s) =>
        s.test_id === null && s.test_series_id === null && s.stage_id === null,
    );
    const templateGroups = {};
    for (const t of templates) {
      const canonical =
        aliasMap[t.name_lower] ||
        (CANONICAL.has(t.name_lower) ? t.name_lower : null);
      if (canonical) {
        const canonicalKey = canonical.toLowerCase().trim();
        if (!templateGroups[canonicalKey]) templateGroups[canonicalKey] = [];
        templateGroups[canonicalKey].push(t.id);
      }
    }

    // Combine into a merge instructions map: duplicate_id -> keeper_id
    const mergeMap = {};

    // Process exact duplicates
    for (const [, ids] of Object.entries(exactGroups)) {
      if (ids.length > 1) {
        const keeper = ids[0];
        for (let i = 1; i < ids.length; i++) {
          mergeMap[ids[i]] = keeper;
        }
      }
    }

    // Process logical template duplicates
    for (const [, ids] of Object.entries(templateGroups)) {
      if (ids.length > 1) {
        const keeper = ids[0];
        for (let i = 1; i < ids.length; i++) {
          mergeMap[ids[i]] = keeper;
        }
      }
    }

    const allDupesToDelete = Object.keys(mergeMap).map(Number);

    if (allDupesToDelete.length === 0) {
      return res.json({
        success: true,
        data: { deleted: 0, message: "No duplicates found" },
      });
    }

    // Discover all tables in public schema with section_id column to update them
    const { rows: tables } = await pool.query(`
      SELECT table_name
      FROM information_schema.columns
      WHERE column_name = 'section_id'
        AND table_schema = 'public'
    `);
    const tableNames = tables
      .map((t) => t.table_name)
      .filter((t) => t !== "test_sections");

    // Split the merge map once — reused per table inside the transaction.
    const dupeIds = Object.keys(mergeMap).map(Number);
    const keeperIds = Object.values(mergeMap).map(Number);

    // FIX: run the entire re-link + delete in ONE transaction. Previously every
    // per-table UPDATE failure was swallowed with `.catch()` and the duplicate
    // rows were DELETED anyway, leaving rows in other tables pointing at
    // section ids that no longer exist. Any failure now rolls everything back.
    const client = await pool.connect();
    let deletedCount = 0;
    try {
      await client.query("BEGIN");
      for (const tableName of tableNames) {
        await client.query(
          `UPDATE "${tableName}" t
           SET section_id = m.keeper_id
           FROM (SELECT unnest($1::int[]) AS dupe_id, unnest($2::int[]) AS keeper_id) AS m
           WHERE t.section_id = m.dupe_id`,
          [dupeIds, keeperIds],
        );
      }

      // Delete the duplicates from test_sections
      const deleteRes = await client.query(
        "DELETE FROM test_sections WHERE id = ANY($1::int[])",
        [allDupesToDelete],
      );
      deletedCount = deleteRes.rowCount;
      await client.query("COMMIT");
    } catch (txErr) {
      await client.query("ROLLBACK");
      throw txErr;
    } finally {
      client.release();
    }

    await invalidateSectionCaches();
    res.json({ success: true, data: { deleted: deletedCount } });
  } catch (error) {
    logger.error("[Sections] Dedup error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// POST /seed-templates — create the 10 unique template sections (idempotent)
router.post("/seed-templates", protect, admin, async (req, res) => {
  try {
    const TEMPLATES = [
      {
        name: "General Intelligence & Reasoning",
        display_order: 1,
        expected_questions: 25,
        total_marks: 50,
        marks_per_question: 2,
        negative_marks: 0.5,
        time_limit: 900,
      },
      {
        name: "General Awareness",
        display_order: 2,
        expected_questions: 25,
        total_marks: 50,
        marks_per_question: 2,
        negative_marks: 0.5,
        time_limit: 900,
      },
      {
        name: "English Language & Comprehension",
        display_order: 3,
        expected_questions: 25,
        total_marks: 50,
        marks_per_question: 2,
        negative_marks: 0.5,
        time_limit: 900,
      },
      {
        name: "Quantitative Aptitude",
        display_order: 4,
        expected_questions: 25,
        total_marks: 50,
        marks_per_question: 2,
        negative_marks: 0.5,
        time_limit: 900,
      },
      {
        name: "General Science",
        display_order: 5,
        expected_questions: 25,
        total_marks: 50,
        marks_per_question: 2,
        negative_marks: 0.5,
        time_limit: 900,
      },
      {
        name: "Computer Knowledge Test",
        display_order: 6,
        expected_questions: 20,
        total_marks: 60,
        marks_per_question: 3,
        negative_marks: 1,
        time_limit: 900,
        is_qualifying: true,
      },
      {
        name: "Statistics",
        display_order: 7,
        expected_questions: 100,
        total_marks: 200,
        marks_per_question: 2,
        negative_marks: 0.5,
        time_limit: 7200,
      },
      {
        name: "General Engineering",
        display_order: 8,
        expected_questions: 100,
        total_marks: 100,
        marks_per_question: 1,
        negative_marks: 0.25,
        time_limit: 7200,
      },
      {
        name: "Trade Specific",
        display_order: 9,
        expected_questions: 75,
        total_marks: 75,
        marks_per_question: 1,
        negative_marks: 0.33,
        time_limit: 3600,
      },
      {
        name: "Data Entry Speed Test",
        display_order: 10,
        expected_questions: 0,
        total_marks: 0,
        marks_per_question: 0,
        negative_marks: 0,
        time_limit: 900,
        is_qualifying: true,
      },
    ];

    // Only insert templates that don't already exist (by name, no scope)
    const { rows: existing } = await pool.query(
      `SELECT LOWER(name) as name FROM test_sections WHERE test_id IS NULL AND test_series_id IS NULL AND stage_id IS NULL`,
    );
    const existingNames = new Set(existing.map((r) => r.name));

    const toInsert = TEMPLATES.filter(
      (t) => !existingNames.has(t.name.toLowerCase()),
    );
    if (toInsert.length === 0) {
      return res.json({
        success: true,
        data: { created: 0, message: "All templates already exist" },
      });
    }

    const created = [];
    for (const t of toInsert) {
      const { rows } = await pool.query(
        `INSERT INTO test_sections (name, description, duration, passing_marks, is_active, display_order, marks_per_question, negative_marks, time_limit, is_locked, instructions, difficulty, shuffle_questions, shuffle_options, expected_questions, total_marks, is_qualifying)
         VALUES ($1, $2, $3, 0, true, $4, $5, $6, $7, false, '', 'medium', false, false, $8, $9, $10)
         RETURNING id, name`,
        [
          t.name,
          `Template section — ${t.name}`,
          Math.round(t.time_limit / 60),
          t.display_order,
          t.marks_per_question,
          t.negative_marks,
          t.time_limit,
          t.expected_questions,
          t.total_marks,
          t.is_qualifying || false,
        ],
      );
      created.push(rows[0]);
    }

    await invalidateSectionCaches();
    res.json({
      success: true,
      data: { created: created.length, sections: created },
    });
  } catch (error) {
    logger.error("[Sections] Seed templates error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// GET /aliases — list all aliases grouped by canonical name
router.get(
  "/aliases",
  protect,
  admin,
  responseCache("admin-section-aliases", 60),
  async (req, res) => {
    try {
      const { rows } = await pool.query(
        "SELECT id, canonical_name, alias_name FROM section_aliases ORDER BY canonical_name, alias_name",
      );
      res.json({ success: true, data: rows });
    } catch (error) {
      logger.error("[Sections] Get aliases error:", error);
      res
        .status(500)
        .json({ success: false, message: "Internal server error" });
    }
  },
);

// POST /aliases — create a new alias
router.post("/aliases", protect, admin, async (req, res) => {
  try {
    const { canonical_name, alias_name } = req.body;
    if (!canonical_name?.trim() || !alias_name?.trim()) {
      return res.status(400).json({
        success: false,
        message: "canonical_name and alias_name are required",
      });
    }
    const { rows } = await pool.query(
      "INSERT INTO section_aliases (canonical_name, alias_name) VALUES ($1, $2) RETURNING *",
      [canonical_name.trim(), alias_name.trim()],
    );
    invalidateAliasCache();
    await invalidateSectionCaches();
    res.status(201).json({ success: true, data: rows[0] });
  } catch (error) {
    if (error.code === "23505") {
      return res
        .status(409)
        .json({ success: false, message: "Alias already exists" });
    }
    logger.error("[Sections] Create alias error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// PUT /aliases/:id — update an alias
router.put("/aliases/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    const { canonical_name, alias_name } = req.body;
    if (!canonical_name?.trim() || !alias_name?.trim()) {
      return res.status(400).json({
        success: false,
        message: "canonical_name and alias_name are required",
      });
    }
    const { rows } = await pool.query(
      "UPDATE section_aliases SET canonical_name = $1, alias_name = $2 WHERE id = $3 RETURNING *",
      [canonical_name.trim(), alias_name.trim(), id],
    );
    if (rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Alias not found" });
    }
    invalidateAliasCache();
    await invalidateSectionCaches();
    res.json({ success: true, data: rows[0] });
  } catch (error) {
    if (error.code === "23505") {
      return res
        .status(409)
        .json({ success: false, message: "Alias already exists" });
    }
    logger.error("[Sections] Update alias error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// DELETE /aliases/:id — delete an alias
router.delete("/aliases/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query("DELETE FROM section_aliases WHERE id = $1", [id]);
    invalidateAliasCache();
    await invalidateSectionCaches();
    res.json({ success: true, message: "Alias deleted" });
  } catch (error) {
    logger.error("[Sections] Delete alias error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// GET /resolve/:name — resolve an alias or section name to its canonical name
router.get("/resolve/:name", protect, admin, async (req, res) => {
  try {
    const rawName = decodeURIComponent(req.params.name || "");
    const canonicalName = await resolveCanonical(rawName);
    res.json({
      success: true,
      data: {
        rawName,
        canonicalName,
        isAlias: canonicalName.toLowerCase() !== rawName.toLowerCase(),
      },
    });
  } catch (error) {
    logger.error("[Sections] Resolve alias error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /:id — single section by ID (MUST be after /aliases, /for-test, /preset, /dedup, /seed-templates, /resolve)
// GET /tree — nested paper/session/section/part/module hierarchy
// MUST be before /:id to avoid being caught by the param route
router.get("/tree", protect, admin, async (req, res) => {
  try {
    const params = [];
    const where = [];
    for (const field of ["test_id", "test_series_id", "stage_id"]) {
      const queryKey = {
        test_id: "testId",
        test_series_id: "testSeriesId",
        stage_id: "stageId",
      }[field];
      const value = req.query[queryKey];
      if (value === undefined || value === "") continue;
      if (/^\d+$/.test(String(value))) {
        params.push(Number(value));
        where.push(`${field} = $${params.length}`);
      }
    }
    const { rows } = await pool.query(
      `SELECT * FROM test_sections
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY display_order NULLS LAST, id`,
      params,
    );
    res.json({ success: true, data: buildSectionTree(rows) });
  } catch (error) {
    logger.error("[Sections] Tree error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

router.get("/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    const includeExamCategoryId = await hasExamCategoryIdColumn();
    const { rows } = await pool.query(
      `
      SELECT ts.*,
             tc.name as category_name,
             tc.slug as category_slug${includeExamCategoryId ? ", ec.label as exam_category_name, ec.slug as exam_category_slug" : ""}
      FROM test_sections ts
      LEFT JOIN test_categories tc ON ts.category_id = tc.id
      ${includeExamCategoryId ? "LEFT JOIN exam_categories ec ON ts.exam_category_id = ec.id" : ""}
      WHERE ts.id = $1
    `,
      [id],
    );

    if (rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Section not found" });
    }

    res.json({ success: true, data: rows[0] });
  } catch (error) {
    logger.error("[Sections] Get by ID error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// POST / — create a new section
router.post("/", protect, admin, async (req, res) => {
  try {
    const validationErrors = validateSectionInput(req.body, false);
    if (validationErrors.length > 0) {
      return res
        .status(400)
        .json({ success: false, message: validationErrors.join("; ") });
    }

    const resolved = await resolveSectionIds(req.body);
    let hierarchy = {};
    try {
      hierarchy = await resolveSectionHierarchy(resolved);
    } catch (error) {
      if (error.status) {
        return res
          .status(error.status)
          .json({ success: false, message: error.message });
      }
      throw error;
    }

    const {
      name,
      category_id,
      exam_category_id,
      test_id,
      test_series_id,
      stage_id,
      description,
      duration,
      passing_marks,
      is_active,
      display_order,
      marks_per_question,
      negative_marks,
      time_limit,
      is_locked,
      instructions,
      difficulty,
      shuffle_questions,
      shuffle_options,
      expected_questions,
      total_marks,
      exam_stage,
      paper,
      session,
      section_code,
      is_qualifying,
      exam_alias,
    } = resolved;

    const includeExamCategoryId = await hasExamCategoryIdColumn();
    const insertCols = [
      "name",
      "category_id",
      ...(includeExamCategoryId ? ["exam_category_id"] : []),
      "test_id",
      "test_series_id",
      "stage_id",
      "description",
      "duration",
      "passing_marks",
      "is_active",
      "display_order",
      "marks_per_question",
      "negative_marks",
      "time_limit",
      "is_locked",
      "instructions",
      "difficulty",
      "shuffle_questions",
      "shuffle_options",
      "expected_questions",
      "total_marks",
      "exam_stage",
      "paper",
      "session",
      "section_code",
      "is_qualifying",
      "exam_alias",
      "parent_id",
      "component_level",
      "code",
      "path",
    ];
    const insertVals = [
      name,
      category_id || null,
      ...(includeExamCategoryId ? [exam_category_id || null] : []),
      test_id || null,
      test_series_id || null,
      stage_id || null,
      description || null,
      duration || 60,
      passing_marks || 0,
      is_active !== false,
      display_order || 0,
      marks_per_question ?? 2,
      negative_marks ?? 0.5,
      time_limit ?? 900,
      is_locked || false,
      instructions || "",
      difficulty || "medium",
      shuffle_questions || false,
      shuffle_options || false,
      expected_questions ?? 0,
      total_marks ?? 0,
      exam_stage || null,
      paper || null,
      session || null,
      section_code || null,
      is_qualifying || false,
      exam_alias || null,
      hierarchy.parent_id ?? null,
      resolved.component_level ?? "section",
      resolved.code || null,
      hierarchy.path ?? name,
    ];
    const placeholders = insertVals.map((_, idx) => `$${idx + 1}`).join(", ");

    const { rows } = await pool.query(
      `
      INSERT INTO test_sections (${insertCols.join(", ")})
      VALUES (${placeholders})
      RETURNING *
    `,
      insertVals,
    );

    await invalidateSectionCaches();
    res.status(201).json({ success: true, data: rows[0] });
  } catch (error) {
    logger.error("[Sections] Create error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// PUT /:id — update a section
router.put("/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;

    const validationErrors = validateSectionInput(req.body, true);
    if (validationErrors.length > 0) {
      return res
        .status(400)
        .json({ success: false, message: validationErrors.join("; ") });
    }

    const resolved = await resolveSectionIds(req.body);
    const includeExamCategoryId = await hasExamCategoryIdColumn();
    let hierarchy = {};
    try {
      hierarchy = await resolveSectionHierarchy(req.body, id);
    } catch (error) {
      if (error.status) {
        return res
          .status(error.status)
          .json({ success: false, message: error.message });
      }
      throw error;
    }

    const nullableTextFields = new Set([
      "description",
      "exam_stage",
      "paper",
      "session",
      "section_code",
      "exam_alias",
    ]);
    const nullableFkFields = new Set([
      "category_id",
      "test_id",
      "test_series_id",
      "stage_id",
      ...(includeExamCategoryId ? ["exam_category_id"] : []),
    ]);
    const allowedFields = [
      "name",
      "category_id",
      ...(includeExamCategoryId ? ["exam_category_id"] : []),
      "test_id",
      "test_series_id",
      "stage_id",
      "description",
      "duration",
      "passing_marks",
      "is_active",
      "display_order",
      "marks_per_question",
      "negative_marks",
      "time_limit",
      "is_locked",
      "instructions",
      "difficulty",
      "shuffle_questions",
      "shuffle_options",
      "expected_questions",
      "total_marks",
      "exam_stage",
      "paper",
      "session",
      "section_code",
      "is_qualifying",
      "exam_alias",
      "parent_id",
      "component_level",
      "code",
    ];

    const setClauses = [];
    const values = [];
    for (const field of allowedFields) {
      if (resolved[field] === undefined) continue;
      let val = resolved[field];
      if (field === "name") {
        val = String(val).trim();
      } else if (nullableFkFields.has(field) || nullableTextFields.has(field)) {
        val = val === null || val === "" ? null : val;
      } else if (field === "instructions" && val === null) {
        val = "";
      }
      values.push(val);
      setClauses.push(`${field} = $${values.length}`);
    }
    if (hierarchy.path !== undefined) {
      values.push(hierarchy.path);
      setClauses.push(`path = $${values.length}`);
    }
    setClauses.push("updated_at = NOW()");
    values.push(id);

    const { rows } = await pool.query(
      `
      UPDATE test_sections
      SET ${setClauses.join(", ")}
      WHERE id = $${values.length}
      RETURNING *
    `,
      values,
    );

    if (rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Section not found" });
    }

    await refreshSectionPaths({
      test_id: rows[0].test_id,
      test_series_id: rows[0].test_series_id,
      stage_id: rows[0].stage_id,
    });
    await invalidateSectionCaches();
    res.json({ success: true, data: rows[0] });
  } catch (error) {
    logger.error("[Sections] Update error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// DELETE /:id — delete a section
router.delete("/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;

    const { rows: sectionRows } = await pool.query(
      "SELECT id, name FROM test_sections WHERE id = $1",
      [id],
    );
    if (sectionRows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Section not found" });
    }

    const { rows: questionRows } = await pool.query(
      "SELECT COUNT(*)::int as count FROM questions WHERE (section::text = $1 OR section = $2) AND is_active = true",
      [String(id), sectionRows[0].name],
    );
    const questionCount = questionRows[0]?.count || 0;

    await pool.query("DELETE FROM test_sections WHERE id = $1", [id]);

    await invalidateSectionCaches();
    res.json({
      success: true,
      message: "Section deleted",
      data: { deletedQuestions: questionCount },
    });
  } catch (error) {
    logger.error("[Sections] Delete error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// ─── Section Alias CRUD ───────────────────────────────────────────
export default router;
