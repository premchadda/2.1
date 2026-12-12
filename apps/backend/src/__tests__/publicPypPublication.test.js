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

const mockReadQuery = jest.fn();
const mockPoolQuery = jest.fn();
const mockFindByIdentifier = jest.fn();
const mockUpdateById = jest.fn();
const mockWithTransaction = jest.fn();

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  readQuery: mockReadQuery,
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: mockPoolQuery },
    dbHelpers: {
      query: mockPoolQuery,
      updateById: mockUpdateById,
      withTransaction: mockWithTransaction,
      toCamel: (row) => row,
    },
    execSavepoint: jest.fn(),
  }),
);
jest.unstable_mockModule("../data/models/index.js", () => ({
  Test: { findByIdentifier: mockFindByIdentifier },
}));
jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  logAuditEvent: jest.fn(),
}));
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => next(),
  admin: (req, res, next) => next(),
}));
jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () => null,
  isRedisReady: () => false,
  recordRedisFailure: jest.fn(),
  recordRedisSuccess: jest.fn(),
}));

const { default: adminTestsRouter } =
  await import("../api/routes/admin-tests.js");
const { default: pypPublicRouter } =
  await import("../api/routes/pyp-public.js");
const { default: pypHierarchyRouter } =
  await import("../api/routes/pyp-hierarchy.js");
const { invalidateResponseCache } =
  await import("../middleware/responseCache.middleware.js");
const { PUBLIC_PYP_CACHE_NAMESPACE, publicPypScope } =
  await import("../modules/tests/publicPypScope.js");

const paper = {
  id: 1,
  title: "Sample Paper",
  status: "published",
  isActive: true,
  pyq_year: 2026,
};
let server;
let origin;
let committedPaper;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  // Use the real cache and routers. Authentication/DB are isolated fixtures.
  app.use(
    "/api/admin",
    (req, res, next) => {
      req.user = { id: 1 };
      next();
    },
    adminTestsRouter,
  );
  app.use("/api/previous-year-papers", pypPublicRouter);
  app.use("/api/pyps", pypHierarchyRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
  jest.clearAllMocks();
  await invalidateResponseCache(PUBLIC_PYP_CACHE_NAMESPACE);
  committedPaper = paper;
  mockReadQuery.mockImplementation(async (sql) => {
    const visible = committedPaper.status === "published";
    if (sql.includes("COUNT(*)"))
      return { rows: [{ total: visible ? "1" : "0" }] };
    if (sql.includes("SELECT DISTINCT"))
      return { rows: visible ? [{ year: 2026 }] : [] };
    return { rows: visible ? [committedPaper] : [] };
  });
  mockPoolQuery.mockResolvedValue({ rows: [] });
  mockFindByIdentifier.mockImplementation(async () => committedPaper);
  mockUpdateById.mockImplementation(async (table, id, patch) => ({
    ...committedPaper,
    ...patch,
  }));
  mockWithTransaction.mockImplementation(async (run) => {
    const updated = await run({ query: mockPoolQuery });
    committedPaper = updated;
    return updated;
  });
});

const archiveURL = () => `${origin}/api/previous-year-papers?year=2026`;

describe("Public PYP publication contract", () => {
  it("shows an unpublish immediately on the next learner request, even with a warm archive cache", async () => {
    const before = await fetch(archiveURL());
    expect((await before.json()).data).toHaveLength(1);
    const warm = await fetch(archiveURL());
    expect(warm.headers.get("X-Cache")).toBe("HIT");
    expect((await warm.json()).data).toHaveLength(1);
    expect(mockReadQuery).toHaveBeenCalledTimes(3);

    const edited = await fetch(`${origin}/api/admin/tests/1/unpublish`, {
      method: "POST",
    });
    expect(edited.status).toBe(200);
    expect((await edited.json()).data).toMatchObject({
      status: "draft",
      isActive: true,
    });

    const after = await fetch(archiveURL());
    expect(after.headers.get("X-Cache")).toBe("MISS");
    expect((await after.json()).data).toEqual([]);
    expect(mockReadQuery).toHaveBeenCalledTimes(6);
  });

  it("uses one public visibility filter for hierarchy data and all counts", async () => {
    mockPoolQuery.mockImplementation(async (sql) => {
      if (sql.includes("SELECT COUNT(*) as total"))
        return { rows: [{ total: "0" }] };
      if (sql.includes("SELECT e.id, e.slug"))
        return { rows: [{ id: 1, title: "Sample Exam" }] };
      return { rows: [] };
    });
    for (const path of [
      "/categories",
      "/categories/all/exams",
      "/exams/sample-exam",
    ]) {
      const response = await fetch(`${origin}/api/pyps${path}`);
      expect(response.status).toBe(200);
      expect((await response.json()).success).toBe(true);
    }

    const paperQueries = mockPoolQuery.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => /(?:FROM|JOIN) tests t\b/.test(sql));
    expect(paperQueries).toHaveLength(8);
    for (const sql of paperQueries) {
      expect(sql).toContain(publicPypScope("t"));
    }
    expect(paperQueries.find((sql) => sql.includes("new_count"))).toContain(
      publicPypScope("latest"),
    );
  });
});
