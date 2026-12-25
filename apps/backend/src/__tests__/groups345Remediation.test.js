import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
import express from "express";

const mockPoolQuery = jest.fn();
const mockPoolConnect = jest.fn();
const mockFind = jest.fn();
const mockFindOne = jest.fn();
const mockFindById = jest.fn();
const mockInsertOne = jest.fn();
const mockUpdateById = jest.fn();
const mockSoftDelete = jest.fn();
const mockColumnExists = jest.fn();
const mockWithTransaction = jest.fn();
const mockFindTestByIdentifier = jest.fn();
const mockTestFind = jest.fn();
const mockTestUpdateById = jest.fn();
const mockIsPro = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: (...args) => mockPoolQuery(...args),
      connect: (...args) => mockPoolConnect(...args),
    },
    ensureTestSectionsSchema: jest.fn(async () => {}),
    execSavepoint: jest.fn(async () => {}),
    withTransaction: (...args) => mockWithTransaction(...args),
    dbHelpers: {
      pool: {
        query: (...args) => mockPoolQuery(...args),
        connect: (...args) => mockPoolConnect(...args),
      },
      tableMap: {
        subjects: "subjects",
        units: "subject_units",
        chapters: "subject_chapters",
        topics: "subject_topics",
        subtopics: "subject_subtopics",
        subjectParts: "subject_parts",
        studyMaterials: "study_materials",
        passages: "passages",
        blogs: "blogs",
        quizzes: "quizzes",
        tagConfigs: "tag_configs",
      },
      query: (...args) => mockPoolQuery(...args),
      find: (...args) => mockFind(...args),
      findOne: (...args) => mockFindOne(...args),
      findById: (...args) => mockFindById(...args),
      insertOne: (...args) => mockInsertOne(...args),
      updateById: (...args) => mockUpdateById(...args),
      softDelete: (...args) => mockSoftDelete(...args),
      columnExists: (...args) => mockColumnExists(...args),
      withTransaction: (...args) => mockWithTransaction(...args),
      toCamel: (row) => row,
    },
  }),
);

jest.unstable_mockModule("../data/models/index.js", () => ({
  Test: {
    findByIdentifier: (...args) => mockFindTestByIdentifier(...args),
    find: (...args) => mockTestFind(...args),
    updateById: (...args) => mockTestUpdateById(...args),
  },
  TestSeries: {
    findByIdentifier: jest.fn(),
  },
  Question: {
    findByIdentifier: jest.fn(),
    findById: jest.fn(),
  },
}));

jest.unstable_mockModule("../data/models/question/Question.js", () => ({
  default: {
    findByIdentifier: jest.fn(),
    findById: jest.fn(),
  },
}));

jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: {
    isPro: (...args) => mockIsPro(...args),
    getTestEntitlement: jest.fn(() => ({ allowed: true })),
  },
}));

// Keep these route-contract fixtures independent of the settings cache.
jest.unstable_mockModule(
  "../middleware/featureAvailability.middleware.js",
  () => {
    const available = () => (_req, _res, next) => next();
    return { requireFeatureAvailable: available, default: available };
  },
);

let mockAuthUser = { id: 1, role: "admin", isAdmin: true };
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = mockAuthUser;
    next();
  },
  auth: (req, _res, next) => {
    req.user = mockAuthUser;
    next();
  },
  admin: (_req, _res, next) => next(),
  optionalAuth: (req, _res, next) => {
    req.user = mockAuthUser;
    next();
  },
  isUserAdminRequest: () => Boolean(mockAuthUser?.isAdmin),
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(async () => {}),
}));

jest.unstable_mockModule("../middleware/rateLimiterFactory.js", () => ({
  createRateLimiter: () => (_req, _res, next) => next(),
  adminLimiter: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/aiRateLimiter.js", () => ({
  aiRateLimiter: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../utils/cache.js", () => ({
  registerStudyCacheReset: jest.fn(),
  registerPracticeCacheReset: jest.fn(),
  invalidateStudyCaches: jest.fn(async () => {}),
  invalidatePracticeCaches: jest.fn(async () => {}),
  invalidateCurriculumCaches: jest.fn(async () => {}),
  invalidateResponseCache: jest.fn(async () => {}),
}));

const blogRouter = (await import("../api/routes/blog.js")).default;
const caRouter = (await import("../api/routes/currentAffairs.js")).default;
const studyRouter = (await import("../api/routes/study.js")).default;
const tagConfigsRouter = (await import("../api/routes/tagConfigs.js")).default;
const adminTestsRouter = (await import("../api/routes/admin-tests.js")).default;
const adminCatalogRouter = (await import("../api/routes/admin-catalog.js"))
  .default;
const adminCurriculumRouter = (
  await import("../api/routes/admin-curriculum.js")
).default;
const adminDynamicRouter = (
  await import("../api/routes/admin-dynamic-content.js")
).default;
const adminEnrollmentsRouter = (
  await import("../api/routes/admin-enrollments.js")
).default;

const adminAuditRouter = (await import("../api/routes/admin-audit.js")).default;

const servers = [];

async function startServer(prefix, router) {
  const app = express();
  app.use(express.json());
  app.use(prefix, router);
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      servers.push(server);
      const { port } = server.address();
      resolve(`http://127.0.0.1:${port}${prefix}`);
    });
  });
}

async function reqJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

describe("Groups 3/4/5 Wave 2B Remediation Regressions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthUser = { id: 1, role: "admin", isAdmin: true };
    mockIsPro.mockReturnValue(false);
    mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    mockFind.mockResolvedValue([]);
    mockFindOne.mockResolvedValue(null);
    mockFindById.mockResolvedValue(null);
    mockInsertOne.mockImplementation(async (_col, data) => ({
      id: 101,
      ...data,
    }));
    mockUpdateById.mockImplementation(async (_col, id, data) => ({
      id,
      ...data,
    }));
    mockSoftDelete.mockResolvedValue(true);
    mockColumnExists.mockResolvedValue(true);
    mockPoolConnect.mockResolvedValue({
      query: (...args) => mockPoolQuery(...args),
      release: jest.fn(),
    });
    mockWithTransaction.mockImplementation(async (fn) =>
      fn({ query: (...args) => mockPoolQuery(...args) }),
    );
  });

  afterEach(async () => {
    while (servers.length) {
      const srv = servers.pop();
      await new Promise((r) => {
        srv.closeAllConnections?.();
        srv.close(r);
      });
    }
  });

  it("blog.js: returns 404 for draft posts on public GET /:id and allows blank content when saving a draft", async () => {
    const base = await startServer("/api/blogs", blogRouter);

    // Non-admin user cannot fetch draft blog
    mockAuthUser = { id: 22, role: "student", isAdmin: false };
    mockFindById.mockResolvedValueOnce({
      id: 9,
      title: "Secret Draft",
      status: "draft",
      is_deleted: false,
    });
    const publicDraft = await reqJson(`${base}/9`);
    expect(publicDraft.status).toBe(404);

    // Admin can save a draft with blank content
    mockAuthUser = { id: 1, role: "admin", isAdmin: true };
    mockPoolQuery.mockResolvedValueOnce({ rows: [] }); // slug check
    const saveDraft = await reqJson(base, {
      method: "POST",
      body: JSON.stringify({
        title: "Empty Content Draft",
        content: "",
        status: "draft",
      }),
    });
    expect(saveDraft.status).toBe(201);
    expect(mockInsertOne).toHaveBeenCalledWith(
      "blogs",
      expect.objectContaining({
        title: "Empty Content Draft",
        status: "draft",
      }),
    );
  });

  it("currentAffairs.js: returns 404 when quiz is missing and scores pre-parsed JSONB questions cleanly", async () => {
    const base = await startServer("/api/current-affairs", caRouter);

    // Missing quiz -> 404 instead of TypeError 500
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });
    const missing = await reqJson(`${base}/12/quiz`);
    expect(missing.status).toBe(404);

    // Pre-parsed JSONB questions -> scored cleanly
    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 77,
            questions: [
              { question: "Q1", options: ["A", "B"], correctAnswer: 1 },
            ],
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 500, correct_count: 1, percentage: 100 }],
      }); // attempt insert
    const attempt = await reqJson(`${base}/12/quiz/attempt`, {
      method: "POST",
      body: JSON.stringify({ answers: { 0: 1 } }),
    });
    expect(attempt.status).toBe(200);
    expect(attempt.body.data).toEqual(
      expect.objectContaining({
        attemptId: 500,
        correctCount: 1,
        totalQuestions: 1,
      }),
    );
  });

  it("study.js: redacts Pro videoUrl/pdfUrl/content for free users and preserves URLs for Pro users", async () => {
    const base = await startServer("/api/study", studyRouter);

    const mockCurriculum = () => {
      mockFind.mockImplementation(async (collection) => {
        if (collection === "studyMaterials") {
          return [{ id: 2, title: "Quant", slug: "quant", subjectId: 2 }];
        }
        if (collection === "subjects") {
          return [{ id: 2, name: "Quant", slug: "quant" }];
        }
        if (collection === "chapters") {
          return [{ id: 20, title: "Ch 1", subjectId: 2, studyMaterialId: 2 }];
        }
        return [];
      });
      // The scoped media reader now uses three parameterized SQL queries.
      // Exercise that path with private media, instead of an empty default
      // pool fixture (or forcing the legacy fallback).
      mockPoolQuery.mockImplementation(async (sql, params) => {
        if (
          /FROM (subject_videos|subject_pdfs|topic_tests) WHERE is_active = true/.test(
            sql,
          )
        ) {
          expect(params[0]).toContain("2");
          expect(params[1]).toContain(20);
          if (sql.includes("FROM subject_videos")) {
            return {
              rows: [
                {
                  id: 300,
                  title: "Pro Video",
                  studyMaterialId: 2,
                  chapterId: 20,
                  videoUrl: "https://cdn.example/secret.mp4",
                  isPro: true,
                  scope_rank: 1,
                },
              ],
            };
          }
          if (sql.includes("FROM subject_pdfs")) {
            return {
              rows: [
                {
                  id: 400,
                  title: "Pro Notes PDF",
                  studyMaterialId: 2,
                  chapterId: 20,
                  pdfUrl: "https://cdn.example/secret.pdf",
                  isPro: true,
                  scope_rank: 1,
                },
              ],
            };
          }
        }
        return { rows: [] };
      });
    };

    mockIsPro.mockReturnValue(false);
    mockFindOne.mockResolvedValueOnce({ id: 2, name: "Quant", slug: "quant" });
    mockCurriculum();
    const freeRes = await reqJson(`${base}/quant`);
    expect(freeRes.status).toBe(200);
    expect(freeRes.body.data.chapters[0].videosList[0].isLocked).toBe(true);
    expect(freeRes.body.data.chapters[0].videosList[0].videoUrl).toBeNull();
    expect(freeRes.body.data.chapters[0].pdfsList[0].isLocked).toBe(true);
    expect(freeRes.body.data.chapters[0].pdfsList[0].pdfUrl).toBeNull();

    mockIsPro.mockReturnValue(true);
    mockFindOne.mockResolvedValueOnce({ id: 2, name: "Quant", slug: "quant" });
    mockCurriculum();
    const proRes = await reqJson(`${base}/quant`);
    expect(proRes.status).toBe(200);
    expect(proRes.body.data.chapters[0].videosList[0].isLocked).toBe(false);
    expect(proRes.body.data.chapters[0].videosList[0].videoUrl).toBe(
      "https://cdn.example/secret.mp4",
    );
    expect(proRes.body.data.chapters[0].pdfsList[0].isLocked).toBe(false);
    expect(proRes.body.data.chapters[0].pdfsList[0].pdfUrl).toBe(
      "https://cdn.example/secret.pdf",
    );
    expect(
      mockPoolQuery.mock.calls.filter(([sql]) =>
        /FROM (subject_videos|subject_pdfs|topic_tests) WHERE is_active = true/.test(
          sql,
        ),
      ),
    ).toHaveLength(6);
  });

  it("tagConfigs.js: looks up /:tag across slug, name, and title cleanly", async () => {
    const base = await startServer("/api/tag-configs", tagConfigsRouter);
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        { id: 1, slug: "live-tests", name: "Live Tests", title: "Live Tests" },
      ],
    });
    const res = await reqJson(`${base}/Live%20Tests`);
    expect(res.status).toBe(200);
    expect(res.body.data.slug).toBe("live-tests");
    const [sql, params] = mockPoolQuery.mock.calls[0];
    expect(sql).toContain("LOWER(slug) = LOWER($1)");
    expect(sql).toContain("LOWER(name) = LOWER($1)");
    expect(sql).toContain("LOWER(title) = LOWER($1)");
    expect(params).toEqual(["Live Tests"]);
  });

  it("admin-tests.js: allows _orphaned reassign and clears scheduledEnd when null is sent", async () => {
    const base = await startServer("/api/admin", adminTestsRouter);

    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 44,
      _orphaned: true,
      testCategoryId: 7,
      stageIds: [1],
    });
    mockFindById.mockResolvedValueOnce({ id: 9, title: "Series 9" });
    mockPoolQuery.mockResolvedValueOnce({
      rows: [{ id: 7, series_stage_scopes: null }],
    });
    mockUpdateById.mockResolvedValueOnce({
      id: 44,
      _orphaned: false,
      seriesId: 9,
    });

    const reassign = await reqJson(`${base}/tests/44/reassign`, {
      method: "PUT",
      body: JSON.stringify({ testSeriesId: 9 }),
    });
    expect(reassign.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "tests",
      44,
      expect.objectContaining({ _orphaned: false, seriesId: 9 }),
    );

    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 44,
      title: "Mock 44",
      version: 2,
      availability: { scheduledEnd: "2026-12-31T00:00:00Z" },
    });
    mockUpdateById.mockResolvedValueOnce({
      id: 44,
      title: "Mock 44",
      end_time: null,
      availability: {},
    });
    const clearEnd = await reqJson(`${base}/tests/44`, {
      method: "PUT",
      body: JSON.stringify({ title: "Mock 44", scheduledEnd: null }),
    });
    expect(clearEnd.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "tests",
      44,
      expect.objectContaining({ end_time: null, availability: {} }),
      expect.anything(),
    );
  });

  it("admin-catalog.js: rejects activating an empty quiz via status-only PUT /quizzes/:id", async () => {
    const base = await startServer("/api/admin", adminCatalogRouter);
    mockFindById.mockResolvedValueOnce({
      id: 15,
      title: "Empty Quiz",
      status: "draft",
      is_active: false,
      question_ids: [],
    });
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ enabled: false }] }); // to_regclass
    mockPoolQuery.mockResolvedValueOnce({ rows: [] }); // questions WHERE quiz_id = 15

    const res = await reqJson(`${base}/quizzes/15`, {
      method: "PUT",
      body: JSON.stringify({ status: "active", isActive: true }),
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/at least 1 question/i);
  });

  it("returns ordered quiz membership and never rewrites it on a rename", async () => {
    const base = await startServer("/api/admin", adminCatalogRouter);
    const quiz = {
      id: 7,
      title: "Original",
      version: 2,
      status: "active",
      is_active: true,
      question_ids: [51, 32],
      total_questions: 2,
    };
    mockFindById.mockResolvedValue(quiz);
    mockUpdateById.mockImplementation(async (_collection, id, changes) => ({
      ...quiz,
      ...changes,
      id,
    }));
    const membership = await reqJson(`${base}/quizzes/7/membership`);
    expect(membership.body.data).toEqual({ questionIds: [51, 32], version: 2 });
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ version: 2 }] });
    const rename = () =>
      reqJson(`${base}/quizzes/7`, {
        method: "PUT",
        body: JSON.stringify({
          title: "Renamed",
          totalQuestions: 0,
          expectedVersion: 2,
        }),
      });
    const saved = await rename();
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({
      title: "Renamed",
      version: 3,
      question_ids: [51, 32],
      total_questions: 2,
    });
    expect(mockPoolQuery).toHaveBeenCalledTimes(1);
    expect(mockUpdateById.mock.calls[0][2]).not.toHaveProperty("question_ids");
    expect(mockUpdateById.mock.calls[0][2]).not.toHaveProperty(
      "total_questions",
    );

    mockPoolQuery.mockResolvedValueOnce({ rows: [{ version: 3 }] });
    const conflict = await rename();
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("VERSION_CONFLICT");
    expect(mockUpdateById).toHaveBeenCalledTimes(1);
  });

  it("admin-curriculum.js: implements Passages CRUD with 409 guard when referenced by active questions", async () => {
    const base = await startServer("/api/admin", adminCurriculumRouter);

    const created = await reqJson(`${base}/passages`, {
      method: "POST",
      body: JSON.stringify({ title: "RC 1", content: "Passage body text." }),
    });
    expect(created.status).toBe(201);
    expect(mockInsertOne).toHaveBeenCalledWith(
      "passages",
      expect.objectContaining({ title: "RC 1", word_count: 3 }),
    );

    mockFindById.mockResolvedValueOnce({
      id: 5,
      title: "RC 1",
      is_deleted: false,
    });
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ cnt: 3 }] }); // referenced questions
    const blockedDel = await reqJson(`${base}/passages/5`, {
      method: "DELETE",
    });
    expect(blockedDel.status).toBe(409);
    expect(blockedDel.body.referenceCount).toBe(3);

    mockFindById.mockResolvedValueOnce({
      id: 5,
      title: "RC 1",
      is_deleted: false,
    });
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ cnt: 0 }] });
    const okDel = await reqJson(`${base}/passages/5`, { method: "DELETE" });
    expect(okDel.status).toBe(200);
  });

  it("admin-dynamic-content.js: persists unit partId and derives topic subject_id from chapter context", async () => {
    const base = await startServer("/api/admin", adminDynamicRouter);

    mockPoolQuery.mockResolvedValue({ rows: [] });
    const unitRes = await reqJson(`${base}/units`, {
      method: "POST",
      body: JSON.stringify({ name: "Algebra", subjectId: 2, partId: 7 }),
    });
    expect(unitRes.status).toBe(201);
    expect(mockInsertOne).toHaveBeenCalledWith(
      "units",
      expect.objectContaining({ name: "Algebra", part_id: 7 }),
    );

    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [{ id: 30, subject_id: 2, unit_id: 10, study_material_id: null }],
      }) // chapter lookup
      .mockResolvedValueOnce({
        rows: [{ id: 2, name: "Quantitative Aptitude" }],
      }); // subject lookup
    const topicRes = await reqJson(`${base}/topics`, {
      method: "POST",
      body: JSON.stringify({ name: "Percentages", chapterId: 30 }),
    });
    expect(topicRes.status).toBe(201);
    expect(mockInsertOne).toHaveBeenCalledWith(
      "topics",
      expect.objectContaining({
        name: "Percentages",
        chapter_id: 30,
        subject_id: 2,
        subject: "Quantitative Aptitude",
      }),
    );
  });

  it("admin-audit.js: filters exact entity IDs with a resource fallback and keeps list redaction", async () => {
    const release = jest.fn();
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ count: "1" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 11,
            user_email: "synthetic@example.invalid",
            new_data: { password: "synthetic-fixture", title: "Changed" },
          },
        ],
      });
    mockPoolConnect.mockResolvedValue({ query, release });

    const base = await startServer("/api/admin/audit-logs", adminAuditRouter);
    const response = await reqJson(
      `${base}?entity_type=questions&entity_id=42&limit=10`,
    );

    expect(response.status).toBe(200);
    expect(response.body.data[0]).toMatchObject({
      user_email: "***@***",
      new_data: { password: "[REDACTED]", title: "Changed" },
    });
    for (const [sql] of query.mock.calls) {
      expect(sql).toContain("al.entity_type = $1");
      expect(sql).toContain("al.entity_id::text = $2");
      expect(sql).toContain("al.entity_id IS NULL AND al.resource_id = $2");
    }
    expect(query.mock.calls[0][1]).toEqual(["questions", "42"]);
    expect(query.mock.calls[1][1]).toEqual(["questions", "42", 10, 0]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("admin-audit.js: rejects an ambiguous entity filter before querying storage", async () => {
    const base = await startServer("/api/admin/audit-logs", adminAuditRouter);
    const response = await reqJson(`${base}?entity_id=1&entity_id=2`);
    expect(response.status).toBe(400);
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });

  it.each(["quiz", "test"])(
    "admin-enrollments.js: filters %s results at SQL pagination boundaries",
    async (assessmentType) => {
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ total: 1 }] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: 88,
              test_id: 12,
              test_title: "Assessment",
              assessment_type: assessmentType,
            },
          ],
        });

      const base = await startServer("/api/admin", adminEnrollmentsRouter);
      const response = await reqJson(
        `${base}/results?assessmentType=${assessmentType}&testId=12&limit=10`,
      );

      expect(response.status).toBe(200);
      expect(response.body.pagination.total).toBe(1);
      expect(response.body.data[0]).toMatchObject({
        assessmentType,
        testId: 12,
      });

      for (const [sql] of mockPoolQuery.mock.calls.slice(0, 2)) {
        expect(sql).toMatch(/LEFT JOIN tests t ON a\.test_id = t\.id/);
        expect(sql).not.toMatch(/JOIN quizzes\b/);
        expect(sql).toContain("live-quizzes");
        expect(sql).toContain("speed-quiz");
        expect(sql).toContain("a.test_id = $1::int");
        expect(sql).toMatch(
          assessmentType === "test"
            ? /AND NOT \(\s*LOWER\(BTRIM/
            : /AND \(\s*LOWER\(BTRIM/,
        );
      }
      expect(mockPoolQuery.mock.calls[0][1]).toEqual(["12"]);
      expect(mockPoolQuery.mock.calls[1][1]).toEqual(["12", 10, 0]);
    },
  );

  it("lists standalone catalog quiz results and opens the saved attempt detail", async () => {
    const id = "4f9748ba-683f-4ff0-b442-2d83b26dd127";
    const row = {
      id,
      quiz_id: 6,
      user_id: 7,
      user_name: "Fixture Learner",
      quiz_snapshot: { title: "Arithmetic", passingMarks: 1 },
      result: {
        score: 2,
        totalMarks: 2,
        passed: true,
        questions: [{ questionText: "2 + 3" }],
      },
      started_at: "2026-01-01T10:00:00Z",
      submitted_at: "2026-01-01T10:01:00Z",
    };
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ total: 1 }] })
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [row] });
    const base = await startServer("/api/admin", adminEnrollmentsRouter);
    const list = await reqJson(
      `${base}/results?assessmentType=catalog-quiz&status=passed&search=Arithmetic`,
    );
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({
      id: `catalog-quiz:${id}`,
      assessmentType: "catalog-quiz",
      testName: "Arithmetic",
    });
    expect(mockPoolQuery.mock.calls[0][1]).toEqual([true, "%Arithmetic%"]);
    const detail = await reqJson(
      `${base}/results/${encodeURIComponent(list.body.data[0].id)}`,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.data.questions).toEqual(row.result.questions);
    expect(mockPoolQuery.mock.calls[2][1]).toEqual([id]);
  });

  it("admin-enrollments.js: rejects an unsupported results assessment filter", async () => {
    const base = await startServer("/api/admin", adminEnrollmentsRouter);
    const response = await reqJson(`${base}/results?assessmentType=catalog`);
    expect(response.status).toBe(400);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("admin-enrollments.js: GET /results/:id reads text/options/correctAnswer from attempt_question_snapshots first", async () => {
    const base = await startServer("/api/admin", adminEnrollmentsRouter);

    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 88,
            user_id: 5,
            test_id: 12,
            score: 2,
            total_marks: 2,
            rank: 1,
            percentile: 99,
            time_spent: 120,
            answers: {},
            status: "completed",
            is_completed: true,
            user_name: "Student 5",
            test_title: "SSC Mock",
            passing_marks: 1,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            question_id: 901,
            snapshot_id: 700,
            question_number: 1,
            snap_text: "Pinned Historical Question",
            snap_options: ["Pinned A", "Pinned B"],
            snap_correct_answer: 1,
            snap_explanation: "Pinned Exp",
            snap_marks: 2,
            snap_negative_marks: 0.5,
            snap_metadata: {},
            selected_option: 0,
            selected_option_id: null,
            is_correct: false,
            is_unattempted: false,
            live_question_text: "Mutated Live Question",
            live_options: ["Live A", "Live B"],
            live_correct_option: 0,
          },
        ],
      });

    const res = await reqJson(`${base}/results/88`);
    expect(res.status).toBe(200);
    const q = res.body.data.questions[0];
    expect(q.questionText).toBe("Pinned Historical Question");
    expect(q.options).toEqual(["Pinned A", "Pinned B"]);
    expect(q.correctOption).toBe(1);
    expect(q.correctOptionLetter).toBe("B");
    expect(q.selectedOption).toBe(0);
    expect(q.selectedOptionLetter).toBe("A");
  });
  it("admin result uses durable graded adaptive snapshots even after bank/answer row deletion and hides pending keys", async () => {
    const base = await startServer("/api/admin", adminEnrollmentsRouter);
    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 88,
            user_id: 5,
            test_id: 12,
            score: 2,
            total_marks: 2,
            correct: 1,
            wrong: 0,
            unattempted: 0,
            metadata: { adaptiveSession: true, pendingSnapshotId: 702 },
            question_results: [
              {
                adaptiveAnswerVersion: 1,
                snapshotId: 701,
                questionId: 901,
                selectedOption: 0,
                isCorrect: true,
                isSkipped: false,
                marks: 2,
                timeSpent: 15,
              },
            ],
            answers: {},
            status: "completed",
            is_completed: true,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            question_id: null,
            snapshot_id: 701,
            question_number: 1,
            snap_text: "Archived question",
            snap_options: ["A", "B"],
            snap_correct_answer: 0,
            snap_marks: 2,
            snap_negative_marks: 0.5,
            snap_metadata: { adaptiveIssued: true, originalQuestionId: 901 },
            selected_option: null,
            is_correct: null,
          },
          {
            question_id: 902,
            snapshot_id: 702,
            question_number: 2,
            snap_text: "Pending",
            snap_options: ["X", "Y"],
            snap_correct_answer: 1,
            snap_metadata: { adaptiveIssued: true, originalQuestionId: 902 },
          },
        ],
      });
    const res = await reqJson(`${base}/results/88`);
    expect(res.status).toBe(200);
    expect(res.body.data.questions).toMatchObject([
      {
        questionId: 901,
        questionText: "Archived question",
        selectedOption: 0,
        correctOption: 0,
        isCorrect: true,
        awardedMarks: 2,
        timeSpent: 15,
      },
    ]);
    expect(res.body.data.summary).toEqual({
      total: 1,
      correct: 1,
      wrong: 0,
      skipped: 0,
      missingAnswerDetails: 0,
    });
    const sql = mockPoolQuery.mock.calls.find(([query]) =>
      String(query).includes("WITH snap_or_ans"),
    )[0];
    expect(sql).toContain("s.answer_row_id ASC NULLS LAST");
    expect(sql).not.toMatch(/COALESCE\([^)]*answer_row_id/);
  });
});
