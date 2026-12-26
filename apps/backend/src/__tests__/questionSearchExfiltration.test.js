import { jest, describe, it, expect, beforeEach } from "@jest/globals";

// #36: authenticated question search must clamp pagination and project only
// the columns the API needs (never the stored embedding or the derived
// search_text, which embeds the question explanation).

const mockClientQuery = jest.fn();
const mockRelease = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { pool: { query: (...args) => mockClientQuery(...args) } },
    pool: {
      query: (...args) => mockClientQuery(...args),
      connect: jest.fn(async () => ({
        query: (...args) => mockClientQuery(...args),
        release: mockRelease,
      })),
    },
  }),
);

const mockSearchByText = jest.fn();
const mockSearchByEmbedding = jest.fn();
const mockSearchByKeywords = jest.fn();
const mockGetById = jest.fn();
const mockRefreshBilingualRows = jest.fn();

jest.unstable_mockModule("../modules/search/questionSearch.service.js", () => ({
  default: {
    searchByText: (...args) => mockSearchByText(...args),
    searchByEmbedding: (...args) => mockSearchByEmbedding(...args),
    searchByKeywords: (...args) => mockSearchByKeywords(...args),
    getById: (...args) => mockGetById(...args),
    refreshBilingualRows: (...args) => mockRefreshBilingualRows(...args),
  },
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
  admin: (_req, _res, next) => next(),
  isUserAdminRequest: () => false,
}));

jest.unstable_mockModule("../middleware/aiRateLimiter.js", () => ({
  aiRateLimiter: (_req, _res, next) => next(),
}));

const { default: QuestionSearchIndex } =
  await import("../data/models/search/QuestionSearchIndex.js");
const { default: searchRouter } =
  await import("../modules/search/questionSearch.routes.js");

const invokeFinalHandler = async (router, method, path, reqOverrides = {}) => {
  const layer = router.stack.find(
    (entry) =>
      entry.route &&
      entry.route.path === path &&
      entry.route.methods?.[method.toLowerCase()],
  );
  if (!layer) throw new Error(`Route ${method} ${path} not found`);
  const handlers = layer.route.stack.map((s) => s.handle);
  const handler = handlers[handlers.length - 1];

  const req = {
    method: method.toUpperCase(),
    path,
    query: {},
    params: {},
    body: {},
    headers: {},
    user: null,
    ...reqOverrides,
  };
  let statusCode = 200;
  let body = null;
  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      body = payload;
      return res;
    },
    setHeader: jest.fn(),
    set: jest.fn(),
  };

  await handler(req, res, (err) => {
    if (err) throw err;
  });

  return { statusCode, body };
};

const selectList = (sql) =>
  sql.slice(sql.indexOf("SELECT"), sql.indexOf("FROM"));

describe("question search exfiltration hardening (#36)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockClientQuery.mockResolvedValue({ rows: [] });
  });

  it("searchByText projects no embedding/search_text and keeps LIMIT/OFFSET parameterized", async () => {
    await QuestionSearchIndex.searchByText("algebra", {
      limit: 50,
      offset: 500,
    });

    const [sql, params] = mockClientQuery.mock.calls[0];
    expect(sql).toContain("LIMIT $2 OFFSET $3");
    expect(params).toEqual(["algebra", 50, 500]);
    expect(sql).toContain("q.is_active = true");
    const select = selectList(sql);
    expect(select).not.toContain("qsi.*");
    // search_text may only appear inside the ts_rank expression, never as a
    // selected output column.
    expect(select).not.toMatch(/(^|,)\s*qsi\.search_text\b/);
  });

  it("uses allowlisted simple FTS for Hindi and retains English stemming", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    expect(await QuestionSearchIndex.searchByText("प्रतिशत")).toEqual([
      { id: 1 },
    ]);
    expect(mockClientQuery.mock.calls[0][0]).toContain(
      "'pg_catalog.simple'::regconfig",
    );
    expect(mockClientQuery.mock.calls[0][1]).toEqual(["प्रतिशत", 20, 0]);
    mockClientQuery.mockClear();
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 2 }] });
    expect(await QuestionSearchIndex.searchByText("theorem")).toEqual([
      { id: 2 },
    ]);
    expect(mockClientQuery.mock.calls[0][0]).toContain(
      "'pg_catalog.english'::regconfig",
    );
    expect(mockClientQuery.mock.calls[1][0]).toContain(
      "'pg_catalog.simple'::regconfig",
    );
  });

  it("does not change dictionaries when a later page exhausts the selected result set", async () => {
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ has_match: true }] });
    expect(
      await QuestionSearchIndex.searchByText("algebra", {
        offset: 40,
        difficulty: "medium",
      }),
    ).toEqual([]);
    expect(mockClientQuery).toHaveBeenCalledTimes(2);
    const [page, probe] = mockClientQuery.mock.calls;
    expect(page[1]).toEqual(["algebra", "medium", 20, 40]);
    expect(probe[0]).toContain("SELECT EXISTS");
    expect(probe[0]).toContain("qsi.difficulty = $2");
    expect(probe[0]).toContain("FROM test_questions active_link");
    expect(probe[1]).toEqual(["algebra", "medium"]);
  });

  it("ignores only an absent optional Hindi config and surfaces operational errors", async () => {
    const optionalMissing = Object.assign(
      new Error('text search configuration "hindi" does not exist'),
      { code: "42704" },
    );
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(optionalMissing);
    expect(await QuestionSearchIndex.searchByText("प्रतिशत")).toEqual([]);
    const out = Object.assign(new Error("permission denied"), {
      code: "42501",
    });
    mockClientQuery.mockClear();
    mockClientQuery.mockRejectedValueOnce(out);
    await expect(QuestionSearchIndex.searchByText("प्रतिशत")).rejects.toBe(out);
    expect(mockClientQuery).toHaveBeenCalledTimes(1);
  });

  it("builds bilingual index text for actual array options without explanation material", async () => {
    mockClientQuery.mockResolvedValueOnce({
      rows: [{ search_text: "Percent प्रतिशत" }],
    });
    expect(await QuestionSearchIndex.buildSearchText(7)).toBe("Percent प्रतिशत");
    const [sql, params] = mockClientQuery.mock.calls[0];
    expect(params).toEqual([7]);
    expect(sql).toContain("q.question_text_hi");
    expect(sql).toContain("to_jsonb(q.options_hi)");
    expect(sql).toContain("jsonb_array_elements_text(to_jsonb(q.options))");
    expect(sql).not.toContain("q.explanation");
    expect(sql).not.toContain("q.correct_option");
    expect(
      await QuestionSearchIndex.extractKeywords("Percent प्रतिशत लाभ"),
    ).toEqual(["percent", "प्रतिशत", "लाभ"]);
  });

  it("uses a bounded bilingual refresh keyset without modifying embedding state", async () => {
    mockClientQuery.mockResolvedValueOnce({
      rows: [{ scanned: 2, updated: 1, next_cursor: "12345678901" }],
    });
    expect(
      await QuestionSearchIndex.refreshBilingualRows(2, "12000000000"),
    ).toEqual({
      scanned: 2,
      updated: 1,
      nextCursor: "12345678901",
      done: false,
    });
    const [sql, params] = mockClientQuery.mock.calls[0];
    expect(params).toEqual(["12000000000", 2]);
    expect(sql).toContain("qsi.id > $1::bigint");
    expect(sql).toContain("ORDER BY qsi.id LIMIT $2");
    expect(sql).toContain("qsi.search_text IS DISTINCT FROM c.search_text");
    expect(sql).not.toContain("SET embedding");
    await expect(
      QuestionSearchIndex.refreshBilingualRows(50, "1 OR TRUE"),
    ).rejects.toThrow("Invalid bilingual");
  });

  it("rejects non-string or blank search before calling the database", async () => {
    for (const q of [["algebra"], "   ", "a".repeat(2001)]) {
      const result = await invokeFinalHandler(searchRouter, "GET", "/search", {
        query: { q },
      });
      expect(result.statusCode).toBe(400);
    }
    expect(mockSearchByText).not.toHaveBeenCalled();
  });

  it("refreshes bilingual rows only on an explicit admin bulk option", async () => {
    mockRefreshBilingualRows.mockResolvedValue({
      scanned: 2,
      updated: 1,
      nextCursor: "15",
      done: false,
    });
    const result = await invokeFinalHandler(
      searchRouter,
      "POST",
      "/index/bulk",
      {
        body: { refreshBilingual: true, limit: 2, afterId: "10" },
      },
    );
    expect(result.statusCode).toBe(200);
    expect(mockRefreshBilingualRows).toHaveBeenCalledWith(2, "10");
    expect(result.body.data).toMatchObject({ nextCursor: "15", updated: 1 });
  });

  it("searchByEmbedding never selects the stored embedding", async () => {
    await QuestionSearchIndex.searchByEmbedding([0.1, 0.2], { limit: 20 });

    const [sql, params] = mockClientQuery.mock.calls[0];
    expect(sql).toContain("ORDER BY similarity DESC LIMIT $3");
    expect(params).toEqual([JSON.stringify([0.1, 0.2]), 0.8, 20]);
    const select = selectList(sql);
    expect(select).not.toContain("qsi.*");
    // The embedding is only an ORDER BY operand, never a selected column.
    expect(select).not.toMatch(/(^|,)\s*qsi\.embedding\b/);
  });

  it("searchByKeywords never selects the stored embedding", async () => {
    await QuestionSearchIndex.searchByKeywords(["algebra"], { limit: 20 });

    const [sql] = mockClientQuery.mock.calls[0];
    expect(sql).toContain("LIMIT $2");
    const select = selectList(sql);
    expect(select).not.toContain("qsi.*");
    expect(select).not.toContain("embedding");
  });

  it("clamps caller-supplied limit/offset on GET /search", async () => {
    mockSearchByText.mockResolvedValue([]);
    const { statusCode } = await invokeFinalHandler(
      searchRouter,
      "GET",
      "/search",
      { query: { q: "algebra", limit: "100000", offset: "100000" } },
    );

    expect(statusCode).toBe(200);
    expect(mockSearchByText).toHaveBeenCalledWith(
      "algebra",
      expect.objectContaining({ limit: 50, offset: 500 }),
    );
  });

  it("clamps negative limits up to 1", async () => {
    mockSearchByText.mockResolvedValue([]);
    await invokeFinalHandler(searchRouter, "GET", "/search", {
      query: { q: "algebra", limit: "-5", offset: "-5" },
    });

    expect(mockSearchByText).toHaveBeenCalledWith(
      "algebra",
      expect.objectContaining({ limit: 1, offset: 0 }),
    );
  });

  it("clamps the embedding and keyword handlers too", async () => {
    mockSearchByEmbedding.mockResolvedValue([]);
    mockSearchByKeywords.mockResolvedValue([]);

    await invokeFinalHandler(searchRouter, "POST", "/search/embedding", {
      body: { embedding: [0.1], limit: "9999" },
    });
    await invokeFinalHandler(searchRouter, "POST", "/search/keywords", {
      body: { keywords: ["algebra"], limit: "9999" },
    });

    expect(mockSearchByEmbedding).toHaveBeenCalledWith(
      [0.1],
      expect.objectContaining({ limit: 50 }),
    );
    expect(mockSearchByKeywords).toHaveBeenCalledWith(
      ["algebra"],
      expect.objectContaining({ limit: 50 }),
    );
  });

  it("scopes each learner search method before result pagination", async () => {
    await QuestionSearchIndex.searchByText("algebra");
    await QuestionSearchIndex.searchByEmbedding([0.1]);
    await QuestionSearchIndex.searchByKeywords(["algebra"]);
    await QuestionSearchIndex.findById("7");

    for (const [sql] of mockClientQuery.mock.calls) {
      expect(selectList(sql)).not.toContain("qsi.keywords");
      expect(sql).toContain("q.is_deleted IS NOT TRUE");
      expect(sql).toContain("q.is_practice IS TRUE");
      expect(sql).toContain("FROM test_questions active_link");
      expect(sql).toContain("FROM test_questions restricted");
      expect(sql).toContain("restricted.question_id = q.id");
      expect(sql).toContain("sm.is_pro IS TRUE");
    }
  });

  it("grants premium question search only for the server-resolved current entitlement", async () => {
    mockSearchByText.mockResolvedValue([]);
    const query = { q: "algebra", canAccessPro: "true" };
    await invokeFinalHandler(searchRouter, "GET", "/search", {
      query,
      user: { passType: "pro_monthly", proExpiry: "2000-01-01" },
    });
    await invokeFinalHandler(searchRouter, "GET", "/search", {
      query,
      user: { passType: "pro_monthly", proExpiry: "2999-01-01" },
    });
    expect(
      mockSearchByText.mock.calls.map(([, args]) => args.canAccessPro),
    ).toEqual([false, true]);
  });

  it("GET /:id omits all private index internals from the response", async () => {
    mockGetById.mockResolvedValue({
      id: 7,
      question_id: 11,
      question_text: "What is 2 + 2?",
      search_text: "What is 2 + 2? 4 Because addition",
      embedding: [0.1, 0.2],
      keywords: ["fixture-keyword"],
      explanation: "hidden fixture",
    });

    const { statusCode, body } = await invokeFinalHandler(
      searchRouter,
      "GET",
      "/:id",
      { params: { id: "7" } },
    );

    expect(statusCode).toBe(200);
    expect(body.data).toEqual({
      id: 7,
      question_id: 11,
      question_text: "What is 2 + 2?",
    });
  });
});
