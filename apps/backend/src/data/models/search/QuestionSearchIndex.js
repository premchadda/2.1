import {
  liveQuestionTestSql,
  proQuestionTestSql,
  visibleQuestionPlacementSql,
} from "../../../modules/tests/questionPlacements.js";
import { dbHelpers } from "../../../infrastructure/database/postgres-helpers.js";

const searchColumns = `qsi.id, qsi.question_id, qsi.difficulty,
  qsi.topic_id, qsi.subtopic_id, qsi.subject, qsi.question_type, qsi.language,
  qsi.is_indexed, qsi.last_indexed_at, qsi.created_at, qsi.updated_at,
  q.question_text, q.question_text_hi`;

// Discoverable learner content must also be available in the practice
// catalog. Authorization follows canonical placement history.
const questionAccessSql = ({ isAdmin, canAccessPro } = {}) => `
  AND q.is_active = true
  AND q.is_deleted IS NOT TRUE
  ${
    isAdmin === true
      ? ""
      : `
    AND (q.is_practice IS TRUE OR q.tags @> ARRAY['practice']::text[]
         OR LOWER(COALESCE(q.category, '')) = 'practice')
    AND ${visibleQuestionPlacementSql("q.id")}
    AND NOT ${liveQuestionTestSql("q.id")}
    ${
      canAccessPro === true
        ? ""
        : `
      AND NOT (COALESCE(q.tags, ARRAY[]::text[]) @> ARRAY['pro']::text[])
      AND LOWER(COALESCE(q.source_config->>'isPro', 'false')) <> 'true'
      AND NOT ${proQuestionTestSql("q.id")}
      AND NOT EXISTS (
        SELECT 1 FROM study_materials sm
        WHERE sm.id = q.study_material_id AND sm.is_pro IS TRUE
      )
    `
    }
  `
  }
`;

// Literal configurations are intentionally allowlisted (never interpolated
// from a request) so the planner can match each expression GIN index.
const FTS_DICTIONARIES = Object.freeze(["english", "simple", "hindi"]);
const isMissingHindiConfiguration = (dictionary, error) =>
  dictionary === "hindi" &&
  ["42704", "22023"].includes(String(error?.code)) &&
  /text search configuration/i.test(String(error?.message || ""));

// The canonical schema stores options as text[], while older indexers also
// handled JSON objects. to_jsonb accepts both shapes without using a JSON
// operator on the array column. Only question/options text is indexed: never
// pull in explanation, correct_option, or answer metadata.
const optionTextSql = (column) => `CASE jsonb_typeof(to_jsonb(${column}))
  WHEN 'array' THEN (
    SELECT string_agg(option.value, ' ' ORDER BY option.position)
    FROM jsonb_array_elements_text(to_jsonb(${column}))
      WITH ORDINALITY AS option(value, position)
  )
  WHEN 'object' THEN (
    SELECT string_agg(option.value, ' ' ORDER BY option.key)
    FROM jsonb_each_text(to_jsonb(${column})) AS option(key, value)
  )
  ELSE NULL END`;

const bilingualSearchTextSql = `CONCAT_WS(' ',
  NULLIF(q.question_text, ''), NULLIF(q.question_text_hi, ''),
  ${optionTextSql("q.options")}, ${optionTextSql("q.options_hi")},
  NULLIF(t.name, ''), NULLIF(s.name, ''), NULLIF(q.difficulty, '')
)`;
const searchKeywordsSql = (textExpression) => `ARRAY(
  SELECT token FROM regexp_split_to_table(
    lower(regexp_replace(${textExpression}, '[[:punct:]]+', ' ', 'g')),
    E'\\s+'
  ) WITH ORDINALITY AS words(token, position)
  WHERE length(token) > 2
  ORDER BY position LIMIT 50
)`;

class QuestionSearchIndex {
  static collection = "question_search_index";

  static async find(query = {}) {
    return dbHelpers.find(this.collection, query);
  }

  static async findById(id, access = {}) {
    if (
      !/^[1-9]\d{0,18}$/.test(String(id)) ||
      BigInt(id) > 9223372036854775807n
    ) {
      return null;
    }
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    const { rows } = await pool.query(
      `SELECT ${searchColumns}
       FROM question_search_index qsi JOIN questions q ON q.id = qsi.question_id
       WHERE qsi.id = $1 ${questionAccessSql(access)}`,
      [id],
    );
    return rows[0] || null;
  }

  static async findByQuestionId(questionId) {
    return dbHelpers.findOne(this.collection, { questionId });
  }

  static async findUnindexed(limit = 100, afterId = null) {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    let client;
    try {
      client = await pool.connect();
      const params = [limit];
      let cursor = "";
      if (afterId != null) {
        params.push(afterId);
        cursor = " AND id > $2";
      }
      const result = await client.query(
        `SELECT id, question_id, search_text, keywords, difficulty, topic_id, subtopic_id, subject, question_type, language, embedding, is_indexed, last_indexed_at, created_at, updated_at FROM question_search_index WHERE is_indexed = false${cursor} ORDER BY id ASC LIMIT $1`,
        params,
      );
      return result.rows;
    } finally {
      if (client) client.release();
    }
  }

  // English stemming is preferred for English queries; the simple
  // dictionary indexes Hindi/Hinglish and is always available in PostgreSQL.
  // Preserve support for custom Hindi configs as an optional last fallback.
  static async searchByText(queryText, options = {}) {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    const {
      difficulty,
      topicId,
      subject,
      language,
      limit = 20,
      offset = 0,
    } = options;
    const filters = [];
    const params = [queryText];
    for (const [column, value] of [
      ["difficulty", difficulty],
      ["topic_id", topicId],
      ["subject", subject],
      ["language", language],
    ]) {
      if (value) {
        params.push(value);
        filters.push(` AND qsi.${column} = $${params.length}`);
      }
    }
    const dictionaries = /\p{Script=Devanagari}/u.test(queryText)
      ? FTS_DICTIONARIES.filter((dict) => dict !== "english")
      : FTS_DICTIONARIES;
    const filterSql = filters.join("");
    for (const dict of dictionaries) {
      const config =
        dict === "hindi"
          ? "'hindi'::regconfig"
          : `'pg_catalog.${dict}'::regconfig`;
      const vector = `to_tsvector(${config}, COALESCE(qsi.search_text, ''))`;
      const query = `plainto_tsquery(${config}, $1)`;
      const from = `
        FROM question_search_index qsi
        JOIN questions q ON q.id = qsi.question_id
        WHERE ${vector} @@ ${query}
          ${questionAccessSql(options)}
          ${filterSql}
      `;
      const sql = `SELECT ${searchColumns}, q.difficulty AS q_difficulty,
        ts_rank(${vector}, ${query}) AS rank
        ${from}
        ORDER BY rank DESC, qsi.id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
      try {
        // pool.query applies the request identity via the primary-pool wrapper.
        // Each pass is independent, so an optional missing dictionary cannot
        // abort a multi-statement transaction and poison later queries.
        const result = await pool.query(sql, [...params, limit, offset]);
        if (result.rows.length > 0) return result.rows;
        if (Number(offset) > 0) {
          // An empty later page must not select a different dictionary from
          // page 1. If this dictionary had any visible matches, it owns all
          // pages even when the offset is past the end.
          const { rows } = await pool.query(
            `SELECT EXISTS(SELECT 1 ${from}) AS has_match`,
            params,
          );
          if (rows[0]?.has_match === true) return [];
        }
      } catch (error) {
        // A missing optional Hindi configuration is harmless. Operational,
        // SQL/RLS, and all mandatory configuration errors must be surfaced.
        if (!isMissingHindiConfiguration(dict, error)) throw error;
      }
    }
    return [];
  }

  static async searchByEmbedding(embedding, options = {}) {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    const {
      difficulty,
      topicId,
      subject,
      language,
      limit = 20,
      threshold = 0.8,
    } = options;
    // Minimal projection: the embedding is only an ORDER BY operand, it
    // must never be selected into the response.
    let sql = `
        SELECT ${searchColumns},
               1 - (qsi.embedding <=> $1::vector) as similarity
        FROM question_search_index qsi
        JOIN questions q ON q.id = qsi.question_id
        WHERE qsi.embedding IS NOT NULL
          AND 1 - (qsi.embedding <=> $1::vector) >= $2
          ${questionAccessSql(options)}
      `;
    const params = [JSON.stringify(embedding), threshold];
    let paramIndex = 3;

    if (difficulty) {
      sql += ` AND qsi.difficulty = $${paramIndex}`;
      params.push(difficulty);
      paramIndex++;
    }
    if (topicId) {
      sql += ` AND qsi.topic_id = $${paramIndex}`;
      params.push(topicId);
      paramIndex++;
    }
    if (subject) {
      sql += ` AND qsi.subject = $${paramIndex}`;
      params.push(subject);
      paramIndex++;
    }
    if (language) {
      sql += ` AND qsi.language = $${paramIndex}`;
      params.push(language);
      paramIndex++;
    }

    sql += ` ORDER BY similarity DESC LIMIT $${paramIndex}`;
    params.push(limit);

    const result = await pool.query(sql, params);
    return result.rows;
  }

  static async searchByKeywords(keywords, options = {}) {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    const { difficulty, topicId, limit = 20 } = options;
    let sql = `
        SELECT ${searchColumns}
        FROM question_search_index qsi
        JOIN questions q ON q.id = qsi.question_id
        WHERE qsi.keywords && $1
          ${questionAccessSql(options)}
      `;
    const params = [keywords];
    let paramIndex = 2;

    if (difficulty) {
      sql += ` AND qsi.difficulty = $${paramIndex}`;
      params.push(difficulty);
      paramIndex++;
    }
    if (topicId) {
      sql += ` AND qsi.topic_id = $${paramIndex}`;
      params.push(topicId);
      paramIndex++;
    }

    sql += ` ORDER BY qsi.id ASC LIMIT $${paramIndex}`;
    params.push(limit);

    const result = await pool.query(sql, params);
    return result.rows;
  }

  static async create(data) {
    const now = new Date();
    const payload = {
      questionId: data.questionId,
      searchText: data.searchText || null,
      keywords: data.keywords || [],
      difficulty: data.difficulty || null,
      topicId: data.topicId || null,
      subtopicId: data.subtopicId || null,
      subject: data.subject || null,
      questionType: data.questionType || null,
      language: data.language || "en",
      embedding: data.embedding || null,
      isIndexed: data.embedding ? true : false,
      lastIndexedAt: data.embedding ? now : null,
      createdAt: now,
      updatedAt: now,
    };
    return dbHelpers.insertOne(this.collection, payload);
  }

  static async updateById(id, data) {
    const update = { ...data, updatedAt: new Date() };
    return dbHelpers.updateById(this.collection, id, update);
  }

  static async setEmbedding(questionId, embedding) {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    // Fail closed: never persist a missing/mismatched vector (pgvector would
    // throw a raw DB error, or worse, store a degraded row as indexed).
    if (!Array.isArray(embedding) || embedding.length === 0) {
      throw new Error("setEmbedding: empty embedding vector");
    }
    const expected = parseInt(process.env.EMBEDDING_DIMENSION) || 1536;
    if (embedding.length !== expected) {
      throw new Error(
        `setEmbedding: dimension mismatch (got ${embedding.length}, expected ${expected})`,
      );
    }
    let client;
    try {
      client = await pool.connect();
      await client.query(
        `UPDATE question_search_index
         SET embedding = $1, is_indexed = true, last_indexed_at = NOW(), updated_at = NOW()
         WHERE question_id = $2`,
        [JSON.stringify(embedding), questionId],
      );
    } finally {
      if (client) client.release();
    }
  }

  static async buildSearchText(questionId) {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    const { rows } = await pool.query(
      `
      SELECT ${bilingualSearchTextSql} AS search_text
      FROM questions q
      LEFT JOIN subject_topics t ON t.id = q.topic_id
      LEFT JOIN subjects s ON s.id = COALESCE(t.subject_id, q.subject_id, q.subject)
      WHERE q.id = $1
    `,
      [questionId],
    );
    return rows[0]?.search_text?.trim() || null;
  }

  static async extractKeywords(searchText) {
    if (!searchText) return [];
    const stopWords = new Set([
      "the",
      "a",
      "an",
      "is",
      "are",
      "was",
      "were",
      "be",
      "been",
      "being",
      "have",
      "has",
      "had",
      "do",
      "does",
      "did",
      "will",
      "would",
      "could",
      "should",
      "may",
      "might",
      "must",
      "shall",
      "can",
      "need",
      "dare",
      "to",
      "of",
      "in",
      "for",
      "on",
      "with",
      "at",
      "by",
      "from",
      "as",
      "into",
      "through",
      "during",
      "before",
      "after",
      "above",
      "below",
      "between",
      "out",
      "off",
      "over",
      "under",
      "again",
      "further",
      "then",
      "once",
      "here",
      "there",
      "when",
      "where",
      "why",
      "how",
      "all",
      "both",
      "each",
      "few",
      "more",
      "most",
      "other",
      "some",
      "such",
      "no",
      "nor",
      "not",
      "only",
      "own",
      "same",
      "so",
      "than",
      "too",
      "very",
      "just",
      "and",
      "but",
      "or",
      "if",
      "while",
      "that",
      "this",
      "these",
      "those",
      "what",
      "which",
      "who",
      "whom",
    ]);
    return searchText
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2 && !stopWords.has(word))
      .slice(0, 50);
  }

  static async upsertFromQuestion(questionId) {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    const searchText = await this.buildSearchText(questionId);
    if (!searchText) return null;

    const keywords = await this.extractKeywords(searchText);

    const result = await pool.query(
      `
        INSERT INTO question_search_index (question_id, search_text, keywords, difficulty, topic_id, subtopic_id, subject, question_type, language, is_indexed, created_at, updated_at)
        SELECT
          q.id,
          $2,
          $3,
          q.difficulty,
          q.topic_id,
          q.subtopic_id,
          s.name,
          q.question_type,
          COALESCE(q.language, 'en'),
          false,
          NOW(),
          NOW()
        FROM questions q
        LEFT JOIN subject_topics t ON t.id = q.topic_id
        LEFT JOIN subjects s ON s.id = COALESCE(t.subject_id, q.subject_id, q.subject)
        WHERE q.id = $1
        ON CONFLICT (question_id) DO UPDATE SET
          search_text = EXCLUDED.search_text,
          keywords = EXCLUDED.keywords,
          difficulty = EXCLUDED.difficulty,
          topic_id = EXCLUDED.topic_id,
          subtopic_id = EXCLUDED.subtopic_id,
          subject = EXCLUDED.subject,
          question_type = EXCLUDED.question_type,
          language = EXCLUDED.language,
          -- Preserve an existing embedding state on re-upsert: resetting
          -- is_indexed=false here would orphan the stored vector and force a
          -- needless re-embed on every question edit.
          is_indexed = question_search_index.is_indexed,
          updated_at = NOW()
        RETURNING *
      `,
      [questionId, searchText, keywords],
    );

    return result.rows[0];
  }

  static async bulkIndexUnindexed(limit = 50) {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    const result = await pool.query(
      `
      INSERT INTO question_search_index
        (question_id, search_text, keywords, difficulty, topic_id, subtopic_id, subject, question_type, language, is_indexed, created_at, updated_at)
      SELECT q.id, indexed.search_text, ${searchKeywordsSql("indexed.search_text")},
        q.difficulty, q.topic_id, q.subtopic_id, COALESCE(s.name, ''), q.question_type,
        COALESCE(q.language, 'en'), false, NOW(), NOW()
      FROM questions q
      LEFT JOIN subject_topics t ON t.id = q.topic_id
      LEFT JOIN subjects s ON s.id = COALESCE(t.subject_id, q.subject_id, q.subject)
      CROSS JOIN LATERAL (SELECT ${bilingualSearchTextSql} AS search_text) indexed
      WHERE q.is_active = true AND q.is_deleted IS NOT TRUE
        AND NOT EXISTS (SELECT 1 FROM question_search_index qsi WHERE qsi.question_id = q.id)
      ORDER BY q.id
      LIMIT $1
      ON CONFLICT (question_id) DO NOTHING
    `,
      [limit],
    );
    return result.rowCount;
  }

  // Explicit admin bulk refresh for pre-existing bilingual entries. Each call
  // is a bounded keyset batch, so no deployment-time mass update is required.
  // Do not discard or rewrite existing embeddings: vector refresh is separate.
  static async refreshBilingualRows(limit = 50, afterId = "0") {
    const batchSize = Math.min(
      Math.max(Number.parseInt(limit, 10) || 50, 1),
      50,
    );
    const cursor = String(afterId ?? "0");
    if (
      !/^\d{1,19}$/.test(cursor) ||
      BigInt(cursor) > 9223372036854775807n ||
      (typeof afterId === "number" && !Number.isSafeInteger(afterId))
    ) {
      throw new Error("Invalid bilingual refresh cursor");
    }
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    const { rows } = await pool.query(
      `
      WITH candidates AS MATERIALIZED (
        SELECT qsi.id, indexed.search_text, ${searchKeywordsSql("indexed.search_text")} AS keywords
        FROM question_search_index qsi
        JOIN questions q ON q.id = qsi.question_id
        LEFT JOIN subject_topics t ON t.id = q.topic_id
        LEFT JOIN subjects s ON s.id = COALESCE(t.subject_id, q.subject_id, q.subject)
        CROSS JOIN LATERAL (SELECT ${bilingualSearchTextSql} AS search_text) indexed
        WHERE qsi.id > $1::bigint AND q.is_active IS TRUE AND q.is_deleted IS NOT TRUE
          AND (NULLIF(q.question_text_hi, '') IS NOT NULL OR q.options_hi IS NOT NULL)
        ORDER BY qsi.id LIMIT $2
      ), updated AS (
        UPDATE question_search_index qsi
        SET search_text = c.search_text, keywords = c.keywords, updated_at = NOW()
        FROM candidates c WHERE qsi.id = c.id
          AND (qsi.search_text IS DISTINCT FROM c.search_text OR qsi.keywords IS DISTINCT FROM c.keywords)
        RETURNING qsi.id
      )
      SELECT (SELECT COUNT(*)::int FROM candidates) AS scanned,
        (SELECT COUNT(*)::int FROM updated) AS updated,
        (SELECT MAX(id)::text FROM candidates) AS next_cursor
    `,
      [cursor, batchSize],
    );
    const scanned = Number(rows[0]?.scanned ?? 0);
    return {
      scanned,
      updated: Number(rows[0]?.updated ?? 0),
      nextCursor: rows[0]?.next_cursor ?? null,
      done: scanned < batchSize,
    };
  }

  static async deleteByQuestionId(questionId) {
    return dbHelpers.deleteByQuery(this.collection, { questionId });
  }

  static async getIndexStats() {
    const { pool } =
      await import("../../../infrastructure/database/postgres-helpers.js");
    let client;
    try {
      client = await pool.connect();
      const result = await client.query(`
        SELECT
          COUNT(*) as total_indexed,
          COUNT(CASE WHEN is_indexed = true THEN 1 END) as with_embeddings,
          COUNT(CASE WHEN is_indexed = false THEN 1 END) as pending_embedding,
          COUNT(DISTINCT topic_id) as topics_covered,
          COUNT(DISTINCT subject) as subjects_covered
        FROM question_search_index
      `);
      return result.rows[0];
    } finally {
      if (client) client.release();
    }
  }

  static async count(query = {}) {
    return dbHelpers.count(this.collection, query);
  }
}

export default QuestionSearchIndex;
