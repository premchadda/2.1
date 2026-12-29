import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import express from "express";
import http from "node:http";

const query = jest.fn();
const toCamel = (row) =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
      value,
    ]),
  );
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
    dbHelpers: { pool: { query }, toCamel },
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = {
      id: 73,
      role: req.headers["x-fixture-role"] === "admin" ? "admin" : "user",
    };
    next();
  },
}));
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(),
}));
jest.unstable_mockModule("../infrastructure/cache/cacheService.js", () => ({
  deleteCacheByPrefix: jest.fn(),
}));
jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: { isPro: () => false },
}));
const { default: bookmarks } = await import("../api/routes/bookmarks.js");
let server, base;
beforeAll(async () => {
  const app = express();
  app.use("/api/bookmarks", bookmarks);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}/api/bookmarks/catalog`;
});
afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => query.mockReset());

const item = (id, itemId) => ({
  id,
  user_id: 73,
  item_type: "question",
  item_id: String(itemId),
  title: "Owned saved",
  notes: "A &amp; B",
  is_active: true,
  subject_key: "1",
  subject_name: "Mathematics",
});
const result = (items = [], count = 0) => ({
  rows: [
    {
      items,
      bookmark_total: String(count),
      total_saved: "25",
      type_counts: { question: 24, video: 1 },
      subjects: [{ id: "1", label: "Mathematics", count: 24 }],
    },
  ],
});

describe("owner-scoped saved items catalog", () => {
  it("retains global category counts and a matching filtered count even on an empty page", async () => {
    query.mockResolvedValueOnce(result([], 2));
    const response = await fetch(
      base +
        "?itemType=question&subject=1&page=2&q=%25_A&difficulty=hard&hasNotes=true",
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      data: [],
      count: 0,
      total: 2,
      page: 2,
      limit: 20,
      facets: { totalSaved: 25, types: { question: 24, video: 1 } },
    });
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("WHERE b.user_id = $1 AND b.is_active = true");
    expect(sql).toContain(
      "FROM filtered ORDER BY created_at DESC, id DESC LIMIT $8 OFFSET $10",
    );
    expect(sql).toContain("strpos(lower(search_document), lower($4))");
    expect(sql).not.toContain("LIKE");
    expect(params).toEqual([
      73,
      "question",
      "1",
      "%_A",
      "hard",
      true,
      "",
      20,
      false,
      20,
      false,
    ]);
  });

  it("filters an exact saved bookmark id and preserves redaction for Pro/live questions", async () => {
    query.mockResolvedValueOnce(
      result([item(21, 101), item(22, 102), item(23, 103)], 3),
    );
    query.mockResolvedValueOnce({
      rows: [
        {
          id: 101,
          question_text: "Pro stem",
          correct_answer: 1,
          explanation: "Pro solution",
          options: ["A", "B"],
          is_pro_question: true,
          is_live_locked: false,
        },
        {
          id: 102,
          question_text: "Live stem",
          correct_answer: 1,
          explanation: "Live solution",
          explanation_hi: "Live HI",
          options: [{ text: "A", isCorrect: true }],
          is_pro_question: false,
          is_live_locked: true,
        },
        {
          id: 103,
          question_text: "Normal stem",
          correct_answer: 1,
          explanation: "Review solution",
          options: ["A", "B"],
          is_pro_question: false,
          is_live_locked: false,
        },
      ],
    });
    const response = await fetch(
      base + "?itemType=question&bookmarkId=21&limit=3",
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(query.mock.calls[0][1]).toEqual([
      73,
      "question",
      "",
      "",
      "",
      false,
      "21",
      3,
      false,
      0,
      false,
    ]);
    expect(query.mock.calls[0][0]).toContain("id::text = $7");
    expect(body.data[0].item).toMatchObject({
      isLocked: true,
      questionText: "Pro question (upgrade required)",
      options: [],
      explanation: null,
    });
    expect(body.data[1].item).toMatchObject({
      isSolutionLocked: true,
      explanation: null,
      explanationHi: null,
      options: [{ text: "A" }],
    });
    expect(body.data[2].item).toMatchObject({
      questionText: "Normal stem",
      explanation: "Review solution",
    });
    expect(
      body.data.every((b) => !Object.hasOwn(b.item, "correctAnswer")),
    ).toBe(true);
    expect(body.data[0].notes).toBe("A & B");
  });

  it("does not evaluate a protected question's search document for Pro or live locks", async () => {
    query.mockResolvedValueOnce(result());
    const response = await fetch(base + "?q=restricted-stem");
    expect(response.status).toBe(200);
    const [sql, params] = query.mock.calls[0];
    const searchCase = sql.slice(
      sql.indexOf("CASE\n"),
      sql.indexOf("END AS search_document"),
    );
    expect(searchCase).toContain("NOT $9::boolean");
    expect(searchCase).toContain("NOT $11::boolean");
    expect(searchCase).toContain("placement_test.end_time");
    expect(searchCase).toContain("THEN ''");
    expect(searchCase).not.toContain("correct_answer");
    expect(searchCase).not.toContain("explanation");
    expect(params[3]).toBe("restricted-stem");
    expect(params[8]).toBe(false);
    expect(params[10]).toBe(false);
    expect((await response.json()).data).toEqual([]);
  });

  it("rejects invalid type, subject and bookmark filters without touching the database", async () => {
    for (const filter of [
      "itemType=news",
      "subject=wrong",
      "bookmarkId=other-user-id",
    ]) {
      expect((await fetch(base + "?" + filter)).status).toBe(400);
    }
    expect(query).not.toHaveBeenCalled();
  });
});
