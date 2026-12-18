import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import express from "express";

const mockFindByIdentifier = jest.fn();
const mockTestCreate = jest.fn();
const mockPoolQuery = jest.fn();
const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();
const mockPoolConnect = jest.fn(async () => ({
  query: mockClientQuery,
  release: mockClientRelease,
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      pool: {
        query: mockPoolQuery,
        connect: mockPoolConnect,
      },
      withTransaction: jest.fn(async (fn) => fn({ query: mockClientQuery })),
      find: jest.fn(async () => []),
    },
    pool: {
      query: mockPoolQuery,
      connect: mockPoolConnect,
    },
  }),
);

jest.unstable_mockModule("../data/models/test/Test.js", () => ({
  default: {
    findByIdentifier: mockFindByIdentifier,
    create: mockTestCreate,
    updateById: jest.fn(),
    find: jest.fn(async () => []),
  },
}));

jest.unstable_mockModule("../data/models/test/TestTemplate.js", () => ({
  default: {
    findByIdentifier: jest.fn(),
    incrementUsageCount: jest.fn(),
  },
}));

const { default: testBuilderService, clearSectionColumnsCache } =
  await import("../modules/tests/testBuilder.service.js");

const protectSpy = jest.fn((req, _res, next) => {
  req.user = { id: 1, role: "admin" };
  next();
});
const adminSpy = jest.fn((_req, _res, next) => next());
const nextMiddleware = (_req, _res, next) => next();

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: protectSpy,
  admin: adminSpy,
}));
jest.unstable_mockModule("../middleware/origin.middleware.js", () => ({
  restrictAdminOrigin: nextMiddleware,
  validateAdminApiKey: nextMiddleware,
}));
jest.unstable_mockModule("../middleware/rateLimiterFactory.js", () => ({
  adminLimiter: nextMiddleware,
}));
jest.unstable_mockModule("../middleware/csrf.middleware.js", () => ({
  validateCsrfToken: nextMiddleware,
}));
jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    loadAdminPermissions: nextMiddleware,
    requireAdminPermission: nextMiddleware,
  }),
);
jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  auditMiddleware: () => nextMiddleware,
}));
jest.unstable_mockModule("../modules/ai/aiClient.js", () => ({
  AI_CONFIG: {},
  FALLBACK_CONFIG: {},
  callAIWithFallback: jest.fn(),
}));

const { default: router } =
  await import("../modules/tests/testBuilder.routes.js");

const COLUMN_ROWS = [
  { column_name: "name" },
  { column_name: "test_id" },
  { column_name: "parent_id" },
  { column_name: "path" },
  { column_name: "duration" },
  { column_name: "display_order" },
  { column_name: "is_active" },
];

describe("testBuilder.service fixes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearSectionColumnsCache();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("createSection guards", () => {
    it("rejects with 404 when the test does not exist without checking out a client", async () => {
      mockFindByIdentifier.mockResolvedValue(null);

      await expect(
        testBuilderService.createSection(999, { name: "Physics" }),
      ).rejects.toMatchObject({
        message: "Test not found",
        statusCode: 404,
      });

      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects with 409 when the test is not in draft status", async () => {
      mockFindByIdentifier.mockResolvedValue({ id: 42, status: "published" });

      await expect(
        testBuilderService.createSection(42, { name: "Physics" }),
      ).rejects.toMatchObject({
        message: "Sections can only be added to draft tests",
        statusCode: 409,
      });

      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("allows non-draft creation only when allowNonDraft option is explicitly set", async () => {
      mockFindByIdentifier.mockResolvedValue({ id: 42, status: "published" });
      mockClientQuery
        .mockResolvedValueOnce({ rows: COLUMN_ROWS })
        .mockResolvedValueOnce({
          rows: [{ id: 10, name: "Physics", test_id: 42 }],
        });

      const section = await testBuilderService.createSection(
        42,
        { name: "Physics" },
        { allowNonDraft: true },
      );

      expect(section).toMatchObject({ id: 10, name: "Physics", test_id: 42 });
    });

    it("rejects invalid parentId with 400 before inserting", async () => {
      mockFindByIdentifier.mockResolvedValue({ id: 42, status: "draft" });

      await expect(
        testBuilderService.createSection(42, {
          name: "Optics",
          parentId: "not-a-number",
        }),
      ).rejects.toMatchObject({
        message: "Invalid parentId",
        statusCode: 400,
      });

      expect(mockClientQuery).not.toHaveBeenCalled();
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rejects cross-test parentId with 400 without inserting an orphan section", async () => {
      mockFindByIdentifier.mockResolvedValue({ id: 42, status: "draft" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });

      await expect(
        testBuilderService.createSection("tst_abc", {
          name: "Optics",
          parentId: 777,
        }),
      ).rejects.toMatchObject({
        message: "Parent section not found in this test",
        statusCode: 400,
      });

      expect(mockClientQuery).toHaveBeenCalledTimes(1);
      expect(mockClientQuery).toHaveBeenCalledWith(
        expect.stringMatching(/WHERE id = \$1 AND test_id = \$2/i),
        [777, 42],
      );
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("links a valid same-test parentId and scopes the update to test_id", async () => {
      mockFindByIdentifier.mockResolvedValue({ id: 42, status: "draft" });
      mockClientQuery
        .mockResolvedValueOnce({
          rows: [{ id: 7, name: "Physics", path: "Physics" }],
        })
        .mockResolvedValueOnce({ rows: COLUMN_ROWS })
        .mockResolvedValueOnce({
          rows: [{ id: 11, name: "Optics", test_id: 42 }],
        })
        .mockResolvedValueOnce({
          rows: [
            { id: 11, name: "Optics", parent_id: 7, path: "Physics / Optics" },
          ],
        });

      const section = await testBuilderService.createSection(42, {
        name: "Optics",
        parentId: 7,
      });

      expect(section).toMatchObject({
        id: 11,
        parent_id: 7,
        path: "Physics / Optics",
      });
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        1,
        expect.stringMatching(/WHERE id = \$1 AND test_id = \$2/i),
        [7, 42],
      );
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        4,
        expect.stringMatching(/WHERE id = \$3 AND test_id = \$4/i),
        [7, "Physics / Optics", 11, 42],
      );
    });

    it("remaps cloned section parent_id values to parentIndex so clone avoids cross-test links", async () => {
      mockFindByIdentifier.mockResolvedValue({
        id: 10,
        status: "published",
        seriesId: null,
      });
      mockPoolQuery
        .mockResolvedValueOnce({
          rows: [
            { id: 100, name: "Physics", parent_id: null, duration: 30 },
            { id: 101, name: "Optics", parent_id: 100, duration: 15 },
          ],
        })
        .mockResolvedValueOnce({ rows: [{ count: "0" }] });

      mockTestCreate.mockResolvedValue({ id: 20, status: "draft" });

      mockClientQuery
        // createSection #1 schema + insert
        .mockResolvedValueOnce({ rows: COLUMN_ROWS })
        .mockResolvedValueOnce({ rows: [{ id: 200, name: "Physics" }] })
        // createSection #2 insert (schema cached)
        .mockResolvedValueOnce({ rows: [{ id: 201, name: "Optics" }] })
        // linkSectionHierarchy update
        .mockResolvedValueOnce({ rows: [] });

      // final getById calls (inside create() and at end of clone())
      mockFindByIdentifier
        .mockResolvedValueOnce({
          id: 10,
          status: "published",
          seriesId: null,
        })
        .mockResolvedValueOnce({ id: 20, status: "draft", seriesId: null })
        .mockResolvedValueOnce({ id: 20, status: "draft", seriesId: null })
        .mockResolvedValueOnce({ id: 20, status: "draft", seriesId: null });

      mockPoolQuery
        .mockResolvedValueOnce({ rows: [] }) // create -> getById sections
        .mockResolvedValueOnce({ rows: [{ count: "0" }] }) // create -> getById count
        .mockResolvedValueOnce({ rows: [] }) // clone -> getQuestions
        .mockResolvedValueOnce({ rows: [] }) // clone -> final getById sections
        .mockResolvedValueOnce({ rows: [{ count: "0" }] }); // clone -> final getById count

      await testBuilderService.clone(10, { title: "Cloned Test" });

      // linkSectionHierarchy must point Optics (201) at cloned Physics (200), never 100
      const hierarchyUpdate = mockClientQuery.mock.calls.find(([sql]) =>
        /UPDATE test_sections\s+SET parent_id = \$1, path = \$2/i.test(sql),
      );
      expect(hierarchyUpdate).toBeDefined();
      expect(hierarchyUpdate[1]).toEqual([200, "Physics / Optics", 201]);
    });
  });

  describe("sectionColumnsCache TTL", () => {
    it("reuses cached schema columns inside the 5-minute TTL and refreshes after expiry", async () => {
      let now = 1_000_000;
      jest.spyOn(Date, "now").mockImplementation(() => now);
      mockFindByIdentifier.mockResolvedValue({ id: 42, status: "draft" });

      mockClientQuery
        .mockResolvedValueOnce({ rows: COLUMN_ROWS })
        .mockResolvedValueOnce({ rows: [{ id: 1, name: "A" }] })
        .mockResolvedValueOnce({ rows: [{ id: 2, name: "B" }] })
        .mockResolvedValueOnce({
          rows: [...COLUMN_ROWS, { column_name: "description" }],
        })
        .mockResolvedValueOnce({ rows: [{ id: 3, name: "C" }] });

      await testBuilderService.createSection(42, { name: "A" });
      now += 60_000; // 1 minute later (still cached)
      await testBuilderService.createSection(42, { name: "B" });
      now += 5 * 60 * 1000; // past TTL (should refresh)
      await testBuilderService.createSection(42, {
        name: "C",
        description: "d",
      });

      const schemaQueries = mockClientQuery.mock.calls.filter(([sql]) =>
        sql.includes("information_schema.columns"),
      );
      expect(schemaQueries).toHaveLength(2);
    });
  });

  describe("getById pool usage", () => {
    it("runs read-only queries concurrently via dbHelpers.pool.query without pool.connect", async () => {
      mockFindByIdentifier.mockResolvedValue({
        id: 55,
        title: "Full Mock",
        seriesId: 9,
      });

      const resolvers = [];
      mockPoolQuery.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolvers.push(resolve);
          }),
      );

      const pending = testBuilderService.getById(55);
      // Allow Promise.all to dispatch queries synchronously after await Test.findByIdentifier
      await Promise.resolve();
      await Promise.resolve();

      expect(mockPoolConnect).not.toHaveBeenCalled();
      expect(mockPoolQuery).toHaveBeenCalledTimes(3);

      resolvers[0]({ rows: [{ id: 1, name: "Sec 1" }] });
      resolvers[1]({ rows: [{ count: "12" }] });
      resolvers[2]({ rows: [{ id: 9, name: "Series 9" }] });

      const result = await pending;
      expect(result).toMatchObject({
        id: 55,
        sections: [{ id: 1, name: "Sec 1" }],
        questionCount: 12,
        series: { id: 9, name: "Series 9" },
      });
    });

    it("skips series query when seriesId is absent", async () => {
      mockFindByIdentifier.mockResolvedValue({ id: 56, title: "Solo Test" });
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ count: "0" }] });

      const result = await testBuilderService.getById(56);

      expect(mockPoolConnect).not.toHaveBeenCalled();
      expect(mockPoolQuery).toHaveBeenCalledTimes(2);
      expect(result.series).toBeNull();
      expect(result.questionCount).toBe(0);
    });
  });

  describe("updateSections guards", () => {
    it("rejects non-array sections with 400 before querying DB", async () => {
      await expect(
        testBuilderService.updateSections(42, null),
      ).rejects.toMatchObject({
        message: "sections array is required",
        statusCode: 400,
      });

      expect(mockFindByIdentifier).not.toHaveBeenCalled();
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects missing test with 404 without checking out a client", async () => {
      mockFindByIdentifier.mockResolvedValue(null);

      await expect(
        testBuilderService.updateSections(999, [{ name: "Physics" }]),
      ).rejects.toMatchObject({
        message: "Test not found",
        statusCode: 404,
      });

      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects non-draft test with 409 without deleting existing sections", async () => {
      mockFindByIdentifier.mockResolvedValue({ id: 42, status: "published" });

      await expect(
        testBuilderService.updateSections(42, [{ name: "Physics" }]),
      ).rejects.toMatchObject({
        message: "Sections can only be updated on draft tests",
        statusCode: 409,
      });

      expect(mockPoolConnect).not.toHaveBeenCalled();
      expect(mockClientQuery).not.toHaveBeenCalled();
    });

    it("updates sections on a draft test using the resolved numeric test id", async () => {
      mockFindByIdentifier.mockResolvedValue({ id: 42, status: "draft" });
      mockClientQuery
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // DELETE
        .mockResolvedValueOnce({ rows: COLUMN_ROWS }) // schema
        .mockResolvedValueOnce({ rows: [{ id: 101, name: "Physics" }] }) // INSERT
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      await testBuilderService.updateSections("tst_abc", [{ name: "Physics" }]);

      expect(mockClientQuery).toHaveBeenCalledWith(
        expect.stringMatching(/DELETE FROM test_sections WHERE test_id = \$1/i),
        [42],
      );
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });
});

describe("testBuilder.routes fixes", () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/test-builder", router);
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}/api/test-builder`;
  });

  afterAll(
    () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );

  beforeEach(() => {
    jest.clearAllMocks();
    clearSectionColumnsCache();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("runs protect and admin only once per request (no duplicate route middleware)", async () => {
    mockFindByIdentifier.mockResolvedValue({ id: 12, title: "T" });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: "0" }] });

    const res = await fetch(`${baseUrl}/12`);

    expect(res.status).toBe(200);
    expect(protectSpy).toHaveBeenCalledTimes(1);
    expect(adminSpy).toHaveBeenCalledTimes(1);
  });

  it("returns 404, 409, and 400 properly for POST /:id/sections and ignores allowNonDraft in body", async () => {
    // 404 missing test
    mockFindByIdentifier.mockResolvedValueOnce(null);
    let res = await fetch(`${baseUrl}/999/sections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Sec", allowNonDraft: true }),
    });
    expect(res.status).toBe(404);

    // 409 non-draft test even if client passes allowNonDraft
    mockFindByIdentifier.mockResolvedValueOnce({ id: 12, status: "published" });
    res = await fetch(`${baseUrl}/12/sections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Sec", allowNonDraft: true }),
    });
    expect(res.status).toBe(409);

    // 400 cross-test parent section
    mockFindByIdentifier.mockResolvedValueOnce({ id: 12, status: "draft" });
    mockClientQuery.mockResolvedValueOnce({ rows: [] });
    res = await fetch(`${baseUrl}/12/sections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Sub", parentId: 888 }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400, 404, and 409 properly for PUT /:id/sections", async () => {
    // 400 non-array sections
    let res = await fetch(`${baseUrl}/12/sections`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sections: "invalid" }),
    });
    expect(res.status).toBe(400);

    // 404 missing test
    mockFindByIdentifier.mockResolvedValueOnce(null);
    res = await fetch(`${baseUrl}/999/sections`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sections: [{ name: "Sec" }] }),
    });
    expect(res.status).toBe(404);

    // 409 non-draft test
    mockFindByIdentifier.mockResolvedValueOnce({ id: 12, status: "published" });
    res = await fetch(`${baseUrl}/12/sections`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sections: [{ name: "Sec" }] }),
    });
    expect(res.status).toBe(409);
  });

  it("returns 404 for missing test and 500 for unexpected DB error on GET /:id", async () => {
    mockFindByIdentifier.mockResolvedValueOnce(null);
    let res = await fetch(`${baseUrl}/404`);
    expect(res.status).toBe(404);

    mockFindByIdentifier.mockRejectedValueOnce(new Error("DB connection lost"));
    res = await fetch(`${baseUrl}/12`);
    expect(res.status).toBe(500);
  });
});
