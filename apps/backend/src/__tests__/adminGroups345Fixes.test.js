import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
import express from "express";
import http from "http";

const mockPoolQuery = jest.fn();
const mockPoolConnect = jest.fn();
const mockFind = jest.fn();
const mockFindOne = jest.fn();
const mockFindById = jest.fn();
const mockInsertOne = jest.fn();
const mockInsertMany = jest.fn();
const mockUpdateById = jest.fn();
const mockSoftDelete = jest.fn();
const mockColumnExists = jest.fn();
const mockGetColumnDataType = jest.fn();
const mockWithTransaction = jest.fn();
const mockInvalidateCache = jest.fn();
const mockClearCache = jest.fn();
const mockFindTestByIdentifier = jest.fn();
const mockFindSeriesByIdentifier = jest.fn();
const mockFindQuestionById = jest.fn();
const mockReadQuestionFile = jest.fn();
jest.unstable_mockModule("../services/import/testContentStorage.js", () => ({
  readTestContentByPath: (...args) => mockReadQuestionFile(...args),
  saveVersionedTestContent: jest.fn(),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: (...args) => mockPoolQuery(...args),
      connect: (...args) => mockPoolConnect(...args),
    },
    ensureTestSectionsSchema: jest.fn(),
    execSavepoint: jest.fn(),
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
        studyMaterials: "study_materials",
      },
      find: (...args) => mockFind(...args),
      findOne: (...args) => mockFindOne(...args),
      findById: (...args) => mockFindById(...args),
      insertOne: (...args) => mockInsertOne(...args),
      insertMany: (...args) => mockInsertMany(...args),
      updateById: (...args) => mockUpdateById(...args),
      softDelete: (...args) => mockSoftDelete(...args),
      columnExists: (...args) => mockColumnExists(...args),
      getColumnDataType: (...args) => mockGetColumnDataType(...args),
      withTransaction: (...args) => mockWithTransaction(...args),
      toCamel: (row) => row,
    },
  }),
);

jest.unstable_mockModule("../data/models/index.js", () => ({
  Test: {
    findByIdentifier: (...args) => mockFindTestByIdentifier(...args),
  },
  TestSeries: {
    findByIdentifier: (...args) => mockFindSeriesByIdentifier(...args),
  },
  Question: {
    findByIdentifier: (...args) => mockFindQuestionById(...args),
    findById: (...args) => mockFindQuestionById(...args),
  },
}));

jest.unstable_mockModule("../data/models/question/Question.js", () => ({
  default: {
    findByIdentifier: (...args) => mockFindQuestionById(...args),
    findById: (...args) => mockFindQuestionById(...args),
  },
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => {
    req.user = { id: 1, role: "admin", email: "admin@trstprep.com" };
    next();
  },
  auth: (req, res, next) => {
    req.user = { id: 1, role: "admin", email: "admin@trstprep.com" };
    next();
  },
  admin: (req, res, next) => next(),
  optionalAuth: (req, res, next) => next(),
  isUserAdminRequest: () => true,
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (req, res, next) => next(),
  invalidateResponseCache: (...args) => mockInvalidateCache(...args),
}));

jest.unstable_mockModule("../infrastructure/cache/cacheService.js", () => ({
  clearCache: (...args) => mockClearCache(...args),
  deleteCacheByPrefix: jest.fn(),
}));

jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  logAuditEvent: jest.fn(),
  auditMiddleware: () => (req, res, next) => next(),
}));

const { default: adminSectionsRouter } =
  await import("../api/routes/admin-sections.js");
const { default: adminNavTagsRouter } =
  await import("../api/routes/admin-navigation-tags.js");
const { default: adminExamsRouter } =
  await import("../api/routes/admin-exams.js");
const { default: adminStagesRouter } =
  await import("../api/routes/admin-stages.js");
const { default: adminTestsRouter } =
  await import("../api/routes/admin-tests.js");
const { default: adminTestSeriesRouter } =
  await import("../api/routes/admin-test-series.js");
const { default: adminQuestionsRouter } =
  await import("../api/routes/admin-questions.js");
const { default: adminCatalogRouter } =
  await import("../api/routes/admin-catalog.js");
const { default: adminDynamicContentRouter } =
  await import("../api/routes/admin-dynamic-content.js");
const { default: adminContentRouter } =
  await import("../api/routes/admin-content.js");
const { default: adminExtrasRouter } =
  await import("../api/routes/admin-extras.js");
const { default: blogRouter } = await import("../api/routes/blog.js");
const { default: questionBuilderService } =
  await import("../modules/questions/questionBuilder.service.js");
const { mapBulkRowToQuestionPayload } =
  await import("../shared/utils/bulkRowMappers.js");

let server;

async function startTestApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/admin/sections", adminSectionsRouter);
  app.use("/api/admin", adminNavTagsRouter);
  app.use("/api/admin", adminExamsRouter);
  app.use("/api/admin", adminStagesRouter);
  app.use("/api/admin", adminTestsRouter);
  app.use("/api/admin", adminTestSeriesRouter);
  app.use("/api/admin", adminQuestionsRouter);
  app.use("/api/admin", adminCatalogRouter);
  app.use("/api/admin", adminDynamicContentRouter);
  app.use("/api/admin", adminContentRouter);
  app.use("/api/admin", adminExtrasRouter);
  app.use("/api/blogs", blogRouter);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

async function stopTestApp() {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
}

describe("Backend Admin Groups 3, 4, 5 Fixes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPoolQuery.mockReset();
    mockPoolConnect.mockReset();
    mockFind.mockReset();
    mockFindOne.mockReset();
    mockFindById.mockReset();
    mockInsertOne.mockReset();
    mockInsertMany.mockReset();
    mockUpdateById.mockReset();
    mockSoftDelete.mockReset();
    mockColumnExists.mockReset();
    mockGetColumnDataType.mockReset();
    mockWithTransaction.mockReset();
    mockFindTestByIdentifier.mockReset();
    mockFindSeriesByIdentifier.mockReset();
    mockFindQuestionById.mockReset();
    mockReadQuestionFile.mockReset();
    mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    mockPoolConnect.mockResolvedValue({
      query: (...args) => mockPoolQuery(...args),
      release: jest.fn(),
    });
    mockWithTransaction.mockImplementation(async (cb) =>
      cb({ query: (...args) => mockPoolQuery(...args) }),
    );
    mockFind.mockResolvedValue([]);
    mockFindOne.mockResolvedValue(null);
    mockFindById.mockResolvedValue(null);
    mockInsertOne.mockImplementation((col, data) =>
      Promise.resolve({ id: 101, ...data }),
    );
    mockInsertMany.mockImplementation((col, rows) =>
      Promise.resolve(rows.map((r, i) => ({ id: 200 + i, ...r }))),
    );
    mockUpdateById.mockImplementation((col, id, data) =>
      Promise.resolve({ id: Number(id) || id, ...data }),
    );
    mockSoftDelete.mockResolvedValue(true);
    mockColumnExists.mockResolvedValue(false);
    mockGetColumnDataType.mockResolvedValue(null);
    mockInvalidateCache.mockResolvedValue(true);
    mockClearCache.mockResolvedValue(true);
  });

  afterEach(async () => {
    await stopTestApp();
  });

  // ===== GROUP 3 =====
  it("admin-sections: scope=linking returns templates + series-linked sections with proper parentheses and invalidates caches on PUT", async () => {
    const base = await startTestApp();

    await fetch(
      `${base}/api/admin/sections?scope=linking&testSeriesId=5&stageId=2`,
    );
    const selectCall = mockPoolQuery.mock.calls.find((c) =>
      String(c[0]).includes("FROM deduped d"),
    );
    expect(selectCall).toBeTruthy();
    expect(selectCall[0]).toContain("d.rn = 1 AND (d.test_id IS NULL AND");
    expect(selectCall[0]).toContain(
      "d.test_series_id IS NULL AND d.stage_id IS NULL",
    );

    mockPoolQuery.mockImplementation(async (sql) => {
      if (String(sql).includes("UPDATE test_sections")) {
        return { rows: [{ id: 12, test_series_id: null }] };
      }
      return { rows: [] };
    });
    const putRes = await fetch(`${base}/api/admin/sections/12`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ test_series_id: null, exam_alias: "" }),
    });
    expect(putRes.status).toBe(200);
    const updateCall = mockPoolQuery.mock.calls.find((c) =>
      String(c[0]).includes("UPDATE test_sections"),
    );
    expect(updateCall[0]).not.toContain("COALESCE(");
    expect(updateCall[1]).toEqual([null, null, "12"]);
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-sections-list");
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-sections-batch");
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-sections-for-test");
  });

  it("admin-navigation-tags: returns 409 on duplicate name, supports includeInactive, cleans filterKey, and invalidates cache", async () => {
    const base = await startTestApp();

    await fetch(`${base}/api/admin/tag-configs`);
    expect(mockFind).toHaveBeenCalledWith(
      "tagConfigs",
      { includeInactive: true },
      100,
      0,
    );

    mockPoolQuery.mockResolvedValueOnce({
      rows: [{ id: 7, name: "PYP", is_deleted: false }],
    });
    const dupRes = await fetch(`${base}/api/admin/tag-configs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "PYP" }),
    });
    expect(dupRes.status).toBe(409);

    mockPoolQuery.mockResolvedValueOnce({ rows: [] });
    const putRes = await fetch(`${base}/api/admin/tag-configs/7`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filterKey: "" }),
    });
    expect(putRes.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "tagConfigs",
      "7",
      expect.objectContaining({ filter_key: null }),
    );
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-tag-configs");
  });

  it("admin-exams: GET /exam-info reads camelCase rows, includes inactive, guards NaN seriesId, round-trips importantDates, and invalidates public caches", async () => {
    const base = await startTestApp();

    mockFind
      .mockResolvedValueOnce([
        {
          id: 9,
          examId: "ssc-cgl",
          slug: "ssc-cgl",
          title: "SSC CGL",
          categoryId: 3,
          year: 2025,
          icon: "🎯",
          isActive: false,
          importantDates: { text: "Tier 1: May 2026" },
        },
      ])
      .mockResolvedValueOnce([
        { id: 3, categoryId: "ssc", label: "SSC", icon: "🏛️" },
      ]);

    const getRes = await fetch(`${base}/api/admin/exam-info`);
    const getBody = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(getBody.data[0]).toEqual(
      expect.objectContaining({
        categoryId: 3,
        categoryLabel: "SSC",
        year: 2025,
        slug: "ssc-cgl",
        icon: "🎯",
        isActive: false,
        importantDates: "Tier 1: May 2026",
      }),
    );

    const badSeriesRes = await fetch(`${base}/api/admin/exam-info`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Test", seriesId: "not-a-number" }),
    });
    expect(badSeriesRes.status).toBe(400);

    mockColumnExists.mockResolvedValueOnce(true);
    mockGetColumnDataType.mockResolvedValueOnce("jsonb");
    const okRes = await fetch(`${base}/api/admin/exam-info`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Valid Exam",
        seriesId: "42",
        year: 2026,
        importantDates: "Form: Jan 10",
      }),
    });
    const okBody = await okRes.json();
    expect(okRes.status).toBe(201);
    expect(mockInsertOne).toHaveBeenCalledWith(
      "exams",
      expect.objectContaining({
        important_dates: JSON.stringify({ text: "Form: Jan 10" }),
      }),
    );
    expect(okBody.data.importantDates).toBe("Form: Jan 10");
    expect(mockInvalidateCache).toHaveBeenCalledWith("exam-info");
    expect(mockInvalidateCache).toHaveBeenCalledWith("exam-categories");

    mockFindById.mockResolvedValueOnce({
      id: 9,
      title: "SSC CGL",
      metadata: { source: "seed" },
    });
    mockColumnExists.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const putRes = await fetch(`${base}/api/admin/exam-info/9`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ importantDates: "Tier 2: Aug 2026" }),
    });
    const putBody = await putRes.json();
    expect(putRes.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "exams",
      "9",
      expect.objectContaining({
        metadata: {
          source: "seed",
          importantDates: "Tier 2: Aug 2026",
        },
      }),
    );
    expect(putBody.data.importantDates).toBe("Tier 2: Aug 2026");
  });

  it("admin-stages: includes inactive stages, whitelists PUT fields, fixes testsByCategory, and invalidates stages-list", async () => {
    const base = await startTestApp();

    await fetch(`${base}/api/admin/stages`);
    expect(mockFind).toHaveBeenCalledWith("stages", { includeInactive: true });

    mockFindById.mockResolvedValueOnce({
      id: 1,
      name: "Tier 1",
      categoryIds: [10],
      examIds: [],
    });
    mockFind
      .mockResolvedValueOnce([{ id: 10, name: "SSC CGL" }])
      .mockResolvedValueOnce([
        { id: 50, testCategoryId: 10, stageId: 1, stageIds: [1] },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const detailsRes = await fetch(`${base}/api/admin/stages/1/details`);
    const detailsBody = await detailsRes.json();
    expect(detailsRes.status).toBe(200);
    expect(detailsBody.data.tests.byCategory).toEqual({ "SSC CGL": 1 });

    await fetch(`${base}/api/admin/stages/1`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Tier I", hackedField: "nope" }),
    });
    const updateArg = mockUpdateById.mock.calls[0][2];
    expect(updateArg.hackedField).toBeUndefined();
    expect(updateArg.name).toBe("Tier I");
    expect(mockInvalidateCache).toHaveBeenCalledWith("stages-list");
  });

  // ===== GROUP 4 =====
  it("does not promote a secondary stage to primary on a test title update", async () => {
    const base = await startTestApp();
    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 8,
      title: "Old title",
      status: "in_review",
      version: 7,
      stageId: null,
      stageIds: [42],
      testCategoryId: 12,
    });
    mockUpdateById.mockResolvedValueOnce({
      id: 8,
      title: "New title",
      status: "in_review",
      version: 8,
    });
    const response = await fetch(`${base}/api/admin/tests/8`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "New title" }),
    });
    expect(response.status).toBe(200);
    const update = mockUpdateById.mock.calls[0][2];
    expect(update).toMatchObject({
      title: "New title",
      status: "in_review",
      stage_id: null,
      stage_ids: [42],
    });
    expect(update).not.toHaveProperty("test_category_id");
  });

  it("returns test status counts without fetching catalog records", async () => {
    const endpoint = await startTestApp();
    const counts = { draft: 8, in_review: 3, scheduled: 0, published: 21 };
    mockPoolQuery.mockResolvedValueOnce({ rows: [counts] });

    const response = await fetch(
      `${endpoint}/api/admin/tests?statusSummary=true`,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: { statusSummary: counts },
    });
    expect(mockFind).not.toHaveBeenCalled();
    expect(mockPoolQuery).toHaveBeenCalledTimes(1);
    expect(mockPoolQuery.mock.calls[0][0]).toMatch(
      /is_active = true AND COALESCE\(is_deleted, false\) = false/,
    );
  });

  it("previews JSON-backed questions without inserting DB rows, using the authoritative stored path", async () => {
    const base = await startTestApp();
    mockFindTestByIdentifier.mockResolvedValue({
      id: 981,
      content_source: "json-file",
      content_path: "storage/tests/981.json",
      total_questions: 3,
    });
    mockReadQuestionFile.mockResolvedValue({
      testId: 981,
      sections: [
        {
          name: "Maths",
          questions: [
            {
              id: 123,
              questionText: "Test question A",
              questionTextHi: "प्रश्न अ",
              options: ["A", "B"],
              optionsHi: ["अ", "ब"],
              optionIds: ["a", "b"],
              correctOptionIds: ["b"],
              correctOption: 1,
              explanation: "Solution",
              questionNumber: 1,
            },
            { id: 123, questionText: "Test question B", questionNumber: 2 },
          ],
        },
        {
          name: "English",
          questions: [
            { id: 123, questionText: "Test question C", questionNumber: 3 },
          ],
        },
      ],
    });
    const response = await fetch(
      `${base}/api/admin/questions/file-preview/981?page=1&limit=1&section=Maths&contentPath=attacker`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      success: true,
      totalQuestions: 3,
      declaredQuestions: 3,
      sections: [
        { name: "Maths", count: 2 },
        { name: "English", count: 1 },
      ],
      pagination: { page: 1, limit: 1, totalCount: 2, totalPages: 2 },
      data: [
        {
          previewKey: "file:1",
          readOnly: true,
          contentSource: "json-file",
          questionText: "Test question A",
          questionTextHi: "प्रश्न अ",
          correctOptionIds: ["b"],
          explanation: "Solution",
        },
      ],
    });
    expect(body.data[0]).not.toHaveProperty("id");
    expect(JSON.stringify(body)).not.toContain("storage/tests/");
    expect(mockReadQuestionFile).toHaveBeenCalledWith(
      "storage/tests/981.json",
      981,
    );
    const next = await (
      await fetch(
        `${base}/api/admin/questions/file-preview/981?page=2&limit=1&section=Maths`,
      )
    ).json();
    expect(next.data[0]).toMatchObject({
      previewKey: "file:2",
      questionText: "Test question B",
    });
    expect(mockInsertOne).not.toHaveBeenCalled();
    expect(mockUpdateById).not.toHaveBeenCalled();
  });

  it("distinguishes unreadable, missing and database-backed tests from a valid empty file", async () => {
    const base = await startTestApp();
    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 981,
      content_source: "database",
    });
    expect(
      (await fetch(`${base}/api/admin/questions/file-preview/981`)).status,
    ).toBe(409);
    expect(mockReadQuestionFile).not.toHaveBeenCalled();
    mockFindTestByIdentifier.mockResolvedValueOnce(null);
    expect(
      (await fetch(`${base}/api/admin/questions/file-preview/981`)).status,
    ).toBe(404);
    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 981,
      content_source: "json-file",
      content_path: "storage/tests/982.json",
      total_questions: 10,
    });
    expect(
      (await fetch(`${base}/api/admin/questions/file-preview/981`)).status,
    ).toBe(503);
    expect(mockReadQuestionFile).not.toHaveBeenCalled();
    mockFindTestByIdentifier.mockResolvedValue({
      id: 981,
      content_source: "json-file",
      content_path: "storage/tests/981.json",
      total_questions: 10,
    });
    mockReadQuestionFile.mockRejectedValueOnce(new Error("secret-path"));
    const failed = await fetch(`${base}/api/admin/questions/file-preview/981`);
    expect(failed.status).toBe(503);
    expect(JSON.stringify(await failed.json())).not.toContain("secret-path");
    mockReadQuestionFile.mockResolvedValueOnce({ sections: [] });
    expect(
      (await fetch(`${base}/api/admin/questions/file-preview/981`)).status,
    ).toBe(503);
    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 981,
      content_source: "json-file",
      content_path: "storage/tests/981.json",
      total_questions: 0,
    });
    mockReadQuestionFile.mockResolvedValueOnce({ sections: [] });
    const empty = await fetch(`${base}/api/admin/questions/file-preview/981`);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({
      success: true,
      data: [],
      totalQuestions: 0,
    });
  });

  it.each([{ examId: 1 }, { examId: "1" }, { exam_id: 1 }])(
    "creates a CGL mains live-test draft with a numeric or string exam ID: %j",
    async (examFields) => {
      const base = await startTestApp();
      mockFindById.mockImplementation(async (table, id) => ({
        id: Number(id),
      }));
      mockPoolQuery.mockImplementation(async (sql) =>
        String(sql).includes("WITH RECURSIVE lineage")
          ? {
              rows: [
                { stage_ids: [2], series_ids: [33], blocked_ancestry: false },
              ],
            }
          : { rows: [] },
      );
      const response = await fetch(`${base}/api/admin/tests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "SSC CGL 2026 Tier 2 Live Mock Test 1",
          slug: "ssc-cgl-2026-tier-2-live-mock-test-1",
          testSeriesId: 33,
          stageId: 2,
          stageIds: [2],
          testCategoryId: 21,
          category: "ssc",
          type: "live-tests",
          duration: 60,
          negativeMarking: 0.5,
          status: "draft",
          isLive: true,
          isComingSoon: true,
          sectionIds: [],
          scheduledAt: "2027-01-02T06:30:00.000Z",
          scheduledEnd: "2027-01-04T04:30:00.000Z",
          ...examFields,
        }),
      });
      expect(response.status).toBe(201);
      expect(mockInsertOne).toHaveBeenCalledWith(
        "tests",
        expect.objectContaining({
          exam_id: 1,
          series_id: 33,
          stage_id: 2,
          test_category_id: 21,
          status: "draft",
          isLive: true,
          end_time: "2027-01-04T04:30:00.000Z",
        }),
        expect.any(Object),
      );
    },
  );

  it.each([0, -1, 1.5, "not-an-id"])(
    "rejects invalid exam identifiers (%j) before creating any test",
    async (examId) => {
      const base = await startTestApp();
      const response = await fetch(`${base}/api/admin/tests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Test draft", examId }),
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: "examId" })]),
      );
      expect(mockInsertOne).not.toHaveBeenCalled();
    },
  );

  it("updates a draft with a numeric exam ID without publishing it", async () => {
    const base = await startTestApp();
    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 55,
      title: "Draft Test",
      status: "draft",
      stageId: 2,
    });
    const response = await fetch(`${base}/api/admin/tests/55`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "CGL live draft",
        examId: 1,
        type: "live-tests",
        isLive: true,
        scheduledAt: "2099-01-02T05:57:00.000Z",
      }),
    });
    expect(response.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "tests",
      55,
      expect.objectContaining({
        exam_id: 1,
        status: "draft",
        is_live: true,
        type: "live-tests",
      }),
      expect.any(Object),
    );
    expect(
      mockPoolQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO live_tests"),
      ),
    ).toBe(false);
  });

  it("publishes an explicit Coming Soon live announcement and blocks clearing it without content", async () => {
    const base = await startTestApp();
    const announced = {
      id: 1036,
      title: "Fixture live mock",
      type: "live-tests",
      status: "draft",
      isComingSoon: true,
      isLive: true,
      isActive: true,
      totalQuestions: 0,
      totalMarks: 0,
      duration: 135,
      scheduledAt: "2099-01-02T05:57:00.000Z",
      version: 1,
    };
    mockFindTestByIdentifier.mockResolvedValueOnce(announced);
    const response = await fetch(`${base}/api/admin/tests/1036/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      data: { status: "published", total_questions: 0, revisionId: null },
    });
    expect(
      mockPoolQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO live_tests"),
      ),
    ).toBe(true);
    mockFindTestByIdentifier.mockResolvedValueOnce({
      ...announced,
      status: "published",
      version: 2,
    });
    mockPoolQuery.mockImplementation(async (sql) =>
      String(sql).includes("SELECT COUNT(*)::int as c FROM questions")
        ? { rows: [{ c: 0 }] }
        : { rows: [] },
    );
    const clear = await fetch(`${base}/api/admin/tests/1036`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: announced.title, isComingSoon: false }),
    });
    expect(clear.status).toBe(400);
    expect(await clear.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: expect.arrayContaining([
        expect.objectContaining({ field: "totalQuestions" }),
      ]),
    });
  });

  it("admin-tests: preserves draft status on PUT, keeps is_active=true on bulk draft, clones foreign sections, and invalidates caches", async () => {
    const base = await startTestApp();

    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 55,
      title: "Draft Test",
      status: "draft",
      stageId: 2,
    });
    // Queries inside syncTestSections: unlinkMissing, existingSections, columns, clone insert
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { id: 10, test_id: null },
          { id: 11, test_id: 99 },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ column_name: "name" }, { column_name: "test_id" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const putRes = await fetch(`${base}/api/admin/tests/55`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Updated Draft Test",
        sectionIds: [10, 11],
      }),
    });
    expect(putRes.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "tests",
      55,
      expect.objectContaining({ status: "draft" }),
      expect.any(Object),
    );
    const cloneCall = mockPoolQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO test_sections"),
    );
    expect(cloneCall[1]).toEqual([55, [11]]);
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-tests-list");
    expect(mockInvalidateCache).toHaveBeenCalledWith("tests-list-v2");

    mockPoolQuery.mockResolvedValueOnce({ rowCount: 2 });
    const bulkStatusRes = await fetch(`${base}/api/admin/tests/bulk-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [1, 2], status: "draft" }),
    });
    expect(bulkStatusRes.status).toBe(200);
    const bulkSqlCall = mockPoolQuery.mock.calls.find((c) =>
      String(c[0]).includes(
        "UPDATE tests SET status = $1::varchar, is_active = $2",
      ),
    );
    expect(bulkSqlCall[0]).not.toContain("is_live =");
    expect(bulkSqlCall[1]).toEqual(["draft", true, [1, 2]]);
  });

  it.each([
    ["/bulk-publish", { testIds: [51, 52], active: true }],
    ["/bulk-status", { ids: [51, 52], status: "published" }],
  ])(
    "rejects an incomplete test in %s before updating the batch",
    async (path, body) => {
      const base = await startTestApp();
      // Match the actual query rather than a shared one-shot mock queue:
      // background schema checks must not consume publication fixtures.
      mockPoolQuery.mockImplementation(async (sql, params) => {
        if (String(sql).includes("SELECT * FROM tests WHERE id = ANY")) {
          return {
            rows: [51, 52].map((id) => ({
              id,
              duration: 30,
              total_marks: 2,
              total_questions: 1,
            })),
          };
        }
        if (String(sql).includes("SELECT COUNT(*)::int as c FROM questions")) {
          return { rows: [{ c: params[0] === 51 ? 1 : 0 }] };
        }
        if (String(sql).includes("q.correct_option")) {
          return {
            rows: [{ id: 1, options: ["A", "B"], correct_option: 0 }],
          };
        }
        return { rows: [], rowCount: 0 };
      });

      const response = await fetch(`${base}/api/admin/tests${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        code: "VALIDATION_FAILED",
        errors: [{ testId: 52, errors: [{ field: "totalQuestions" }] }],
      });
      expect(
        mockPoolQuery.mock.calls.some(([sql]) => /UPDATE tests SET/.test(sql)),
      ).toBe(false);
    },
  );

  it.each([
    ["/bulk-publish", { testIds: [51, 52], active: true }],
    ["/bulk-status", { ids: [51, 52], status: "published" }],
  ])(
    "rejects an absent or deleted requested test in %s without a partial update",
    async (path, body) => {
      const base = await startTestApp();
      mockPoolQuery.mockImplementation(async (sql) => {
        if (String(sql).includes("SELECT * FROM tests WHERE id = ANY")) {
          expect(sql).toContain("is_deleted IS NOT TRUE");
          return {
            rows: [
              { id: 51, duration: 30, total_marks: 2, total_questions: 1 },
            ],
          };
        }
        if (String(sql).includes("SELECT COUNT(*)::int as c FROM questions"))
          return { rows: [{ c: 1 }] };
        if (String(sql).includes("q.correct_option"))
          return { rows: [{ id: 1, options: ["A", "B"], correct_option: 0 }] };
        return { rows: [], rowCount: 0 };
      });
      const response = await fetch(`${base}/api/admin/tests${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: "VALIDATION_FAILED",
        errors: [{ testId: 52, errors: [{ field: "testId" }] }],
      });
      expect(
        mockPoolQuery.mock.calls.some(([sql]) => /UPDATE tests SET/.test(sql)),
      ).toBe(false);
    },
  );

  it("rejects malformed bulk IDs and unknown status without updating tests", async () => {
    const base = await startTestApp();
    for (const body of [
      { ids: [51, true], status: "published" },
      { ids: [51, "1e3"], status: "published" },
      { ids: [51], status: "typo" },
    ]) {
      const response = await fetch(`${base}/api/admin/tests/bulk-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }
    expect(
      mockPoolQuery.mock.calls.some(([sql]) => /UPDATE tests SET/.test(sql)),
    ).toBe(false);
  });

  it("publishes a ready test using the validated placement count", async () => {
    const base = await startTestApp();
    mockFindTestByIdentifier.mockResolvedValueOnce({
      id: 50,
      duration: 30,
      total_marks: 2,
    });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ c: 1 }] })
      .mockResolvedValueOnce({
        rows: [{ id: 1, options: ["A", "B"], correct_option: 0 }],
      });
    mockUpdateById.mockResolvedValueOnce({ id: 50 });
    const response = await fetch(`${base}/api/admin/tests/50/publish`, {
      method: "POST",
    });
    expect(response.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "tests",
      50,
      expect.objectContaining({ status: "published", total_questions: 1 }),
      expect.objectContaining({ query: expect.any(Function) }),
    );
  });

  it("updates the marks and section of an existing test placement", async () => {
    const base = await startTestApp();
    mockFindById.mockResolvedValueOnce({ id: 300, testId: 20 });
    mockUpdateById.mockResolvedValueOnce({ id: 300, testId: 20 });
    mockPoolQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("SELECT tq.test_id FROM test_questions tq")
        ? [{ test_id: 20 }]
        : [{ id: 1, q_count: "1", total_marks: "3" }],
    }));

    const response = await fetch(`${base}/api/admin/questions/300`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ marks: 3, negativeMarks: 0, sectionId: 17 }),
    });
    expect(response.status).toBe(200);
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE test_questions"),
      [20, 300, 3, 0, true, 17],
    );
  });

  it("rejects a subtopic from a different topic before saving the question", async () => {
    const base = await startTestApp();
    mockFindById.mockResolvedValueOnce({ id: 300, topic_id: 12 });
    mockPoolQuery.mockResolvedValueOnce({
      rows: [{ chapter_id: 4, subtopic_parent_id: 13 }],
    });

    const response = await fetch(`${base}/api/admin/questions/300`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subtopicId: 22 }),
    });
    expect(response.status).toBe(400);
    expect(mockUpdateById).not.toHaveBeenCalled();
  });

  it("persists cycles by their canonical slug, rejects cross-exam links, and clears links explicitly", async () => {
    const base = await startTestApp();
    const send = (path, method, payload) =>
      fetch(`${base}/api/admin${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    mockPoolQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("FROM exam_seasons") ? [{ id: 40, exam_id: 12 }] : [],
    }));
    const invalid = await send("/test-series", "POST", {
      title: "Test Series",
      examId: 4,
      seasonId: "ssc-2027",
    });
    expect(invalid.status).toBe(400);
    expect(mockInsertOne).not.toHaveBeenCalled();
    const saved = await send("/test-series", "POST", {
      title: "Test Series",
      examId: 12,
      seasonId: "ssc-2027",
    });
    expect(saved.status).toBe(201);
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("LOWER(season_slug)"),
      ["ssc-2027"],
    );
    expect(mockInsertOne).toHaveBeenCalledWith(
      "testSeries",
      expect.objectContaining({ exam_id: 12, season_id: 40 }),
    );

    mockFindSeriesByIdentifier.mockResolvedValue({
      id: 7,
      examId: 12,
      seasonId: 40,
    });
    const stale = await send("/test-series/7", "PUT", { examId: 4 });
    expect(stale.status).toBe(400);
    const cleared = await send("/test-series/7", "PUT", {
      examId: 4,
      season_id: null,
    });
    expect(cleared.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "testSeries",
      7,
      expect.objectContaining({ exam_id: 4, season_id: null }),
    );
  });

  it("adds canonical subject IDs to linked materials and legacy chapters without equating both IDs", async () => {
    const base = await startTestApp();
    mockColumnExists.mockResolvedValue(true);
    mockFind.mockResolvedValueOnce([{ id: 4, subject_id: 17, title: "Notes" }]);
    const materials = await fetch(`${base}/api/admin/study-materials`);
    expect(materials.status).toBe(200);
    expect((await materials.json()).data[0]).toMatchObject({
      id: 4,
      subjectId: 17,
    });
    mockPoolQuery.mockClear();
    const chapters = await fetch(`${base}/api/admin/chapters?subjectId=17`);
    expect(chapters.status).toBe(200);
    const [sql, values] = mockPoolQuery.mock.calls[0];
    expect(values).toEqual([17]);
    expect(sql).toContain("m.id = subject_chapters.study_material_id");
    expect(sql).toContain("SELECT m.subject_id FROM study_materials");
  });

  it("admin-test-series: excludes live tests from totalTests and soft-deletes in transaction hiding orphaned tests", async () => {
    const base = await startTestApp();

    mockFind.mockResolvedValueOnce([{ id: 7, title: "SSC Series" }]);
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        {
          series_id: 7,
          actual_count: "4",
          live_count: "2",
          free_count: "1",
          raw_tests: [],
        },
      ],
    });
    const listRes = await fetch(`${base}/api/admin/test-series`);
    const listBody = await listRes.json();
    expect(listBody.data[0].totalTests).toBe(4);
    expect(listBody.data[0].liveTests).toBe(2);

    mockFindSeriesByIdentifier.mockResolvedValueOnce({ id: 7, title: "SSC" });
    const delRes = await fetch(`${base}/api/admin/test-series/7`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    const orphanUpdateCall = mockPoolQuery.mock.calls.find((c) =>
      String(c[0]).includes("SET _orphaned = true"),
    );
    expect(orphanUpdateCall[0]).toContain("status = 'draft'");
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-tests-orphaned");
    expect(mockInvalidateCache).toHaveBeenCalledWith("tests-list-v2");
  });

  it("clears an explicitly unlinked passage without rewriting question placements", async () => {
    const base = await startTestApp();
    mockFindById.mockResolvedValueOnce({
      id: 303,
      passage_id: 87,
      questionNumber: 4,
    });
    mockUpdateById.mockResolvedValueOnce({
      id: 303,
      passage_id: null,
      questionNumber: 4,
    });
    mockPoolQuery.mockImplementation(async (sql) => ({
      rows: String(sql).includes("as next_version")
        ? [{ next_version: 1 }]
        : [],
    }));
    const response = await fetch(`${base}/api/admin/questions/303`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passageId: null, questionText: "Updated stem" }),
    });
    expect(response.status).toBe(200);
    const patch = mockUpdateById.mock.calls[0][2];
    expect(patch).toMatchObject({
      passageId: null,
      question_text: "Updated stem",
      question_number: 4,
    });
    expect(patch).not.toHaveProperty("testId");
    expect(
      mockPoolQuery.mock.calls.some(([sql]) =>
        /UPDATE test_questions/.test(String(sql)),
      ),
    ).toBe(false);
  });

  it("admin-questions & questionBuilder & bulkRowMappers: retires old test_questions on testId change, restores Hindi text properly, and honors bulk subject", async () => {
    const base = await startTestApp();

    mockFindById.mockResolvedValueOnce({ id: 300, testId: 10 });
    mockUpdateById.mockResolvedValueOnce({ id: 300, testId: 20 });
    mockPoolQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("SELECT tq.test_id FROM test_questions tq")
        ? [{ test_id: 10 }]
        : [{ q_count: "1", total_marks: "2", max_idx: 0 }],
    }));

    const putRes = await fetch(`${base}/api/admin/questions/300`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ testId: 20, questionText: "Updated Q" }),
    });
    expect(putRes.status).toBe(200);
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE test_questions SET is_active = false"),
      [10, [300]],
    );
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-questions-stats");

    // questionBuilder restoreVersion preserves question_text_hi separately from options_hi
    mockFindQuestionById.mockResolvedValueOnce({
      id: 300,
      questionText: "Current EN",
      options: ["A", "B"],
      correctOption: 0,
    });
    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            question_id: 300,
            version_number: 1,
            text: "Old EN",
            options: ["A", "B"],
            correct_answer: 1,
            metadata: {
              question_text_hi: "Hindi Question",
              options_hi: ["क", "ख"],
            },
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ next_version: 2 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 300, question_text_hi: "Hindi Question" }],
      });

    await questionBuilderService.restoreVersion(300, 1, 1);
    const restoreCall = mockPoolQuery.mock.calls.find((c) =>
      String(c[0]).includes("UPDATE questions SET"),
    );
    expect(restoreCall[1][1]).toBe("Hindi Question");
    expect(restoreCall[1][3]).toBe(JSON.stringify(["क", "ख"]));

    // bulkRowMappers honors config.subject
    mockFind.mockResolvedValueOnce([{ id: 8, name: "Quantitative Aptitude" }]);
    const mapped = await mapBulkRowToQuestionPayload(
      { questionText: "2+2?", optionA: "3", optionB: "4", correctOption: "B" },
      { subject: "Quantitative Aptitude" },
    );
    expect(mapped.subject).toBe(8);
  });

  it("admin-catalog: requires >=1 active question for active quiz, rejects inactive fallback questions, and duplicates questionIds", async () => {
    const base = await startTestApp();

    const emptyActiveRes = await fetch(`${base}/api/admin/quizzes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Empty Active",
        status: "active",
        isActive: true,
      }),
    });
    expect(emptyActiveRes.status).toBe(400);

    const emptyDraftRes = await fetch(`${base}/api/admin/quizzes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Empty Draft",
        status: "draft",
        isActive: false,
      }),
    });
    expect(emptyDraftRes.status).toBe(201);

    mockPoolQuery.mockResolvedValueOnce({ rows: [{ id: 50 }] });
    const fallbackActiveRes = await fetch(`${base}/api/admin/quizzes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Fallback Quiz",
        status: "active",
        isActive: true,
        questionIds: [50],
      }),
    });
    expect(fallbackActiveRes.status).toBe(400);

    mockFindById.mockResolvedValueOnce({
      id: 9,
      title: "Original Quiz",
      slug: "orig",
    });
    mockPoolQuery.mockResolvedValue({ rows: [] });
    const dupRes = await fetch(`${base}/api/admin/quizzes/9/duplicate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questionIds: [11, 12] }),
    });
    expect(dupRes.status).toBe(201);
    const quizSyncCall = mockPoolQuery.mock.calls.find((c) =>
      String(c[0]).includes(
        "UPDATE questions SET quiz_id = $1 WHERE id = ANY($2) AND quiz_id IS NULL",
      ),
    );
    expect(quizSyncCall).toBeTruthy();
  });

  // ===== GROUP 5 =====
  it("admin-dynamic-content: returns numeric id alongside publicId and honors filters/isActive in GET fallback", async () => {
    const base = await startTestApp();

    mockColumnExists.mockResolvedValueOnce(true);
    mockPoolQuery.mockRejectedValueOnce(new Error("simulated SQL failure"));
    mockFind.mockResolvedValueOnce([
      { id: "chp_1", _id: 15, chapterId: 3, isActive: false },
      { id: "chp_2", _id: 16, chapterId: 99, isActive: true },
    ]);

    const res = await fetch(`${base}/api/admin/topics?chapterId=3`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toEqual(
      expect.objectContaining({
        id: 15,
        _id: 15,
        numericId: 15,
        publicId: "chp_1",
      }),
    );
  });

  it("admin-content: GET /study-materials uses grouped counts for real topics, persists icon, and filters/whitelists videos/pdfs/topic-tests", async () => {
    const base = await startTestApp();

    mockFind.mockResolvedValueOnce([{ id: 5, title: "Maths" }]);
    mockPoolQuery.mockImplementation(async (sql) => ({
      rows: String(sql).includes("AS count_kind")
        ? [
            { mid: 5, count_kind: "topics", cnt: 12 },
            { mid: 5, count_kind: "videos", cnt: 3 },
            { mid: 5, count_kind: "pdf", cnt: 2 },
            { mid: 5, count_kind: "tests", cnt: 5 },
          ]
        : [],
    }));

    const smRes = await fetch(`${base}/api/admin/study-materials`);
    const smBody = await smRes.json();
    expect(smRes.status).toBe(200);
    expect(smBody.data[0]).toEqual(
      expect.objectContaining({ topics: 12, videos: 3, pdf: 2, tests: 5 }),
    );
    const aggregateCalls = mockPoolQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("AS count_kind"),
    );
    expect(aggregateCalls).toHaveLength(1);
    expect(aggregateCalls[0][0]).toContain("UNION ALL");
    expect(aggregateCalls[0][0]).toContain("COUNT(DISTINCT test_id)");
    expect(aggregateCalls[0][1]).toEqual([[5]]);

    await fetch(`${base}/api/admin/study-materials`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Physics", icon: "Atom" }),
    });
    expect(mockInsertOne).toHaveBeenCalledWith(
      "studyMaterials",
      expect.objectContaining({ icon: "Atom" }),
    );

    await fetch(`${base}/api/admin/subject-videos?topicId=42`);
    expect(mockFind).toHaveBeenCalledWith("subjectVideos", {
      includeInactive: true,
      topicId: "42",
    });

    await fetch(
      `${base}/api/admin/subject-videos?topicId=42&includeInactive=false`,
    );
    expect(mockFind).toHaveBeenCalledWith("subjectVideos", {
      isActive: true,
      topicId: "42",
    });

    await fetch(`${base}/api/admin/topic-tests/8`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        testId: 77,
        testType: "sectional",
        chapterId: "",
        topicId: 14,
      }),
    });
    expect(mockUpdateById).toHaveBeenCalledWith(
      "topicTests",
      "8",
      expect.objectContaining({
        testId: 77,
        testType: "sectional",
        chapterId: null,
        topicId: 14,
      }),
    );
  });

  it("falls back to independent material counts when an optional legacy table is missing", async () => {
    const base = await startTestApp();
    mockFind.mockResolvedValueOnce([{ id: 5, title: "Maths" }]);
    mockPoolQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (
        text.includes("AS count_kind") ||
        text.includes("FROM subject_videos")
      ) {
        throw Object.assign(new Error("missing fixture table"), {
          code: "42P01",
        });
      }
      if (text.includes("FROM subject_topics"))
        return { rows: [{ mid: 5, cnt: 12 }] };
      if (text.includes("FROM subject_pdfs"))
        return { rows: [{ mid: 5, cnt: 2 }] };
      if (text.includes("COUNT(DISTINCT test_id)"))
        return { rows: [{ mid: 5, cnt: 5 }] };
      return { rows: [] };
    });

    const response = await fetch(`${base}/api/admin/study-materials`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data[0]).toEqual(
      expect.objectContaining({ topics: 12, videos: 0, pdf: 2, tests: 5 }),
    );
  });

  it("admin-extras & blog: maps current_affairs fields cleanly and preserves publishedAt & slug uniqueness on PUT /blogs/:id", async () => {
    const base = await startTestApp();

    const caRes = await fetch(`${base}/api/admin/current-affairs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Budget 2026",
        summary: "Key highlights",
        isImportant: true,
        tags: ["economy"],
        source: "PIB",
        language: "en",
      }),
    });
    expect(caRes.status).toBe(201);
    expect(mockInsertOne).toHaveBeenCalledWith(
      "currentAffairs",
      expect.objectContaining({
        title: "Budget 2026",
        excerpt: "Key highlights",
        is_featured: true,
        metadata: expect.objectContaining({
          tags: ["economy"],
          source: "PIB",
          language: "en",
        }),
      }),
    );

    mockFindById.mockResolvedValueOnce({
      id: 3,
      title: "Old Title",
      slug: "custom-slug",
      publishedAt: "2026-01-01T00:00:00.000Z",
    });
    // The sections router also runs a delayed startup SQL check. Select by
    // query and arguments so that unrelated work cannot consume this fixture.
    mockPoolQuery.mockImplementation(async (sql, params) =>
      /SELECT id FROM blogs WHERE slug = \$1 AND id != \$2/.test(String(sql)) &&
      params?.[0] === "taken-slug" &&
      String(params?.[1]) === "3"
        ? { rows: [{ id: 99 }], rowCount: 1 }
        : { rows: [], rowCount: 0 },
    );
    const dupSlugRes = await fetch(`${base}/api/blogs/3`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "taken-slug" }),
    });
    expect(dupSlugRes.status).toBe(409);

    mockFindById.mockResolvedValueOnce({
      id: 3,
      title: "Old Title",
      slug: "custom-slug",
      publishedAt: "2026-01-01T00:00:00.000Z",
    });
    const okBlogRes = await fetch(`${base}/api/blogs/3`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "New Title",
        status: "published",
        featured_image: "/img/b.png",
        author_name: "Editor",
        is_featured: true,
      }),
    });
    expect(okBlogRes.status).toBe(200);
    const blogUpdateArg = mockUpdateById.mock.calls.at(-1)[2];
    expect(blogUpdateArg.published_at).toBeUndefined();
    expect(blogUpdateArg.slug).toBeUndefined();
    expect(blogUpdateArg.featured_image).toBe("/img/b.png");
    expect(blogUpdateArg.author_name).toBe("Editor");
    expect(blogUpdateArg.is_featured).toBe(true);
  });

  it("returns 409 if the database rejects a duplicate blog slug after the preflight check", async () => {
    const base = await startTestApp();
    mockFindById.mockResolvedValue({ id: 3, slug: "old-slug" });
    mockUpdateById.mockRejectedValueOnce(
      Object.assign(new Error("unique index conflict"), {
        code: "23505",
        constraint: "blogs_slug_unique_active",
      }),
    );
    const response = await fetch(`${base}/api/blogs/3`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "competing-slug" }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      success: false,
      message: "A blog post with this slug already exists",
    });
  });
});
