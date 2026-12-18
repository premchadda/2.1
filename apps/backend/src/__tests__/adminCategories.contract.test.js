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
const txClient = { query: jest.fn() };
const mockTransaction = jest.fn();
const mockFind = jest.fn();
const mockFindById = jest.fn();
const mockInsertOne = jest.fn();
const mockUpdateById = jest.fn();
const mockSoftDelete = jest.fn();
const mockInvalidateCache = jest.fn();
const mockColumnExists = jest.fn();
const mockCategoryGraph = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
    dbHelpers: {
      find: (...args) => mockFind(...args),
      findById: (...args) => mockFindById(...args),
      insertOne: (...args) => mockInsertOne(...args),
      updateById: (...args) => mockUpdateById(...args),
      softDelete: (...args) => mockSoftDelete(...args),
      withTransaction: (...args) => mockTransaction(...args),
      getTableName: () => "test_categories",
      columnExists: (...args) => mockColumnExists(...args),
    },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => {
    req.user = { id: 1, role: "admin" };
    next();
  },
  admin: (req, res, next) => next(),
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (req, res, next) => next(),
  invalidateResponseCache: (...args) => mockInvalidateCache(...args),
}));

const { default: adminCategoriesRouter } =
  await import("../api/routes/admin-categories.js");
const { normalizeFields } = await import("../middleware/normalize-fields.js");

let server;

async function startServer() {
  const app = express();
  app.use(express.json());
  // Apply real admin router middleware
  app.use(normalizeFields({ methods: ["POST", "PUT", "PATCH"] }));
  app.use("/api/admin", adminCategoriesRouter);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  return `http://127.0.0.1:${port}/api/admin`;
}

async function stopServer() {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
}

describe("Admin Categories Contract & Normalization Tests", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPoolQuery.mockResolvedValue({ rows: [] });
    txClient.query.mockReset().mockImplementation(async (sql) => {
      if (sql.includes("FROM information_schema.columns"))
        return { rows: (await mockColumnExists()) ? [{ exists: 1 }] : [] };
      if (sql.includes("SELECT id, parent_id, is_deleted"))
        return { rows: await mockCategoryGraph() };
      return { rows: [] };
    });
    mockCategoryGraph.mockReset().mockResolvedValue([]);
    mockTransaction.mockReset().mockImplementation((cb) => cb(txClient));
    mockColumnExists.mockResolvedValue(true);
    mockCategoryGraph.mockResolvedValue([]);
    mockFindById.mockResolvedValue(null);
    mockInsertOne.mockImplementation((collection, data) =>
      Promise.resolve({ id: 99, ...data }),
    );
    mockUpdateById.mockImplementation((collection, id, data) =>
      Promise.resolve({ id, ...data }),
    );
    mockSoftDelete.mockResolvedValue(true);
    mockInvalidateCache.mockResolvedValue(true);
  });

  afterEach(async () => {
    await stopServer();
  });

  it("stores normalized exact series and stage pairs on create", async () => {
    const base = await startServer();
    const response = await fetch(`${base}/test-categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Exact scope",
        stageIds: [999],
        testSeriesId: [888],
        seriesStageScopes: [
          { seriesId: "3", stageId: 2 },
          { seriesId: 3, stageId: 2 },
        ],
      }),
    });
    expect(response.status).toBe(201);
    expect(txClient.query).toHaveBeenCalledWith(
      expect.stringContaining("LEFT JOIN stages"),
      ['[{"seriesId":3,"stageId":2}]'],
    );
    expect(mockInsertOne).toHaveBeenCalledWith(
      "testCategories",
      expect.objectContaining({
        stageIds: [2],
        seriesStageScopes: '[{"seriesId":3,"stageId":2}]',
      }),
      txClient,
    );
    expect(txClient.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO test_category_series"),
      [99, 3],
    );
  });

  it("validates exact IDs and returns a conflict if the schema has not been migrated", async () => {
    const base = await startServer();
    const request = (seriesStageScopes) =>
      fetch(`${base}/test-categories/7`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seriesStageScopes }),
      });
    expect((await request([{ seriesId: true, stageId: 2 }])).status).toBe(400);
    txClient.query
      .mockResolvedValueOnce({ rows: [] }) // hierarchy lock
      .mockResolvedValueOnce({ rows: [{ exists: 1 }] }) // metadata
      .mockResolvedValueOnce({ rows: [{ missing: 1 }] });
    expect((await request([{ seriesId: 3, stageId: 2 }])).status).toBe(400);
    mockColumnExists.mockResolvedValueOnce(false);
    expect((await request([])).status).toBe(409);
    expect(mockUpdateById).not.toHaveBeenCalled();
  });

  it("POST /test-categories preserves all camelCase fields through normalizeFields", async () => {
    const base = await startServer();

    // Mock parent category chain so level and parentId are verified.
    // Levels are derived from the parent's real depth in the graph:
    // root (0) -> parent (1) -> new category (2).
    mockFindById.mockResolvedValue({
      id: 12,
      name: "Parent Mock",
      parentId: 11,
      level: 1,
    });
    mockCategoryGraph.mockResolvedValue([
      { id: 11, name: "Root Mock", parentId: null, level: 0 },
      { id: 12, name: "Parent Mock", parentId: 11, level: 1 },
    ]);

    const payload = {
      name: "SSC CGL Tier 1",
      slug: "ssc-cgl-tier-1",
      parentId: 12,
      stageIds: [4, 5],
      displayOrder: 7,
      isActive: false,
      examCategoryId: "3",
      testSeriesId: [10, 11],
    };

    const response = await fetch(`${base}/test-categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.success).toBe(true);

    // Verify insertOne received all fields correctly
    expect(mockInsertOne).toHaveBeenCalledWith(
      "testCategories",
      expect.objectContaining({
        name: "SSC CGL Tier 1",
        slug: "ssc-cgl-tier-1",
        parentId: 12,
        level: 2, // real depth: root(0) -> parent(1) -> new category(2)
        examCategoryId: "3",
        stageIds: [4, 5],
        displayOrder: 7,
        isActive: false,
      }),
      txClient,
    );

    // Verify junction table insert
    expect(txClient.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO test_category_series"),
      expect.arrayContaining([99, 10, 11]),
    );

    // Verify cache invalidation
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-test-categories");
    expect(mockInvalidateCache).toHaveBeenCalledWith("test-categories");
    expect(mockInvalidateCache).toHaveBeenCalledWith("test-categories-tree");
  });

  it("POST /exam-categories populates category_id and auto-generates slug when omitted", async () => {
    const base = await startServer();

    const payload = {
      id: "railways",
      label: "Railway Recruitment Board",
      slug: "",
      displayOrder: 3,
      isActive: true,
    };

    const response = await fetch(`${base}/exam-categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.success).toBe(true);

    expect(mockInsertOne).toHaveBeenCalledWith(
      "examCategories",
      expect.objectContaining({
        category_id: "railways",
        label: "Railway Recruitment Board",
        slug: "railways",
        display_order: 3,
        is_active: true,
      }),
    );

    expect(mockInvalidateCache).toHaveBeenCalledWith("exam-categories");
  });

  it("PUT /test-categories/:id prevents circular self-parenting and descendant parenting", async () => {
    const base = await startServer();

    // 1. Cannot set self as parent
    const selfParentRes = await fetch(`${base}/test-categories/5`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: 5 }),
    });
    expect(selfParentRes.status).toBe(400);

    // 2. Cannot set descendant as parent
    mockCategoryGraph.mockResolvedValue([
      { id: 5, name: "Parent", parent_id: null },
      { id: 6, name: "Child", parent_id: 5 },
      { id: 7, name: "Grandchild", parent_id: 6 },
    ]);

    const descendantParentRes = await fetch(`${base}/test-categories/5`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: 7 }),
    });
    expect(descendantParentRes.status).toBe(400);
  });

  it("DELETE /test-categories/:id cleans junction table and cascades soft deletes", async () => {
    const base = await startServer();

    mockCategoryGraph.mockResolvedValue([
      { id: 10, parent_id: null },
      { id: 11, parent_id: 10 },
      { id: 12, parent_id: 11 },
    ]);

    const response = await fetch(`${base}/test-categories/10`, {
      method: "DELETE",
    });

    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);

    // Verify junction rows for [10, 11, 12] were deleted
    expect(txClient.query).toHaveBeenCalledWith(
      expect.stringContaining(
        "DELETE FROM test_category_series WHERE test_category_id = ANY($1)",
      ),
      [[10, 11, 12]],
    );

    // Verify soft delete called for all
    expect(mockSoftDelete).toHaveBeenCalledWith(
      "testCategories",
      11,
      1,
      txClient,
    );
    expect(mockSoftDelete).toHaveBeenCalledWith(
      "testCategories",
      12,
      1,
      txClient,
    );
    expect(mockSoftDelete).toHaveBeenCalledWith(
      "testCategories",
      10,
      1,
      txClient,
    );

    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-test-categories");
  });

  it("GET /test-categories supports includeInactive=true", async () => {
    const base = await startServer();

    await fetch(`${base}/test-categories?includeInactive=true`);
    expect(mockFind).toHaveBeenCalledWith("testCategories", {
      includeInactive: true,
    });

    await fetch(`${base}/test-categories`);
    expect(mockFind).toHaveBeenCalledWith("testCategories", { isActive: true });
  });

  it("PUT /exam-categories/:id preserves business key category_id and invalidates cache", async () => {
    const base = await startServer();

    const payload = {
      id: 2,
      categoryId: "ssc",
      category_id: "ssc",
      label: "Staff Selection Commission (Updated)",
      slug: "ssc",
      displayOrder: 1,
      isActive: true,
    };

    const response = await fetch(`${base}/exam-categories/2`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);

    expect(mockUpdateById).toHaveBeenCalledWith(
      "examCategories",
      "2",
      expect.objectContaining({
        category_id: "ssc",
        categoryId: "ssc",
        label: "Staff Selection Commission (Updated)",
        display_order: 1,
      }),
    );
    expect(mockInvalidateCache).toHaveBeenCalledWith("exam-categories");
  });

  it("PUT /test-categories/:id recalculates descendant levels when reparented", async () => {
    const base = await startServer();

    // Real-depth chain: Root(0) -> New Parent(1); Moved Node(0) -> Child(1)
    // -> Grandchild(2). Moving Moved Node under New Parent makes them 2/3/4.
    mockCategoryGraph.mockResolvedValue([
      { id: 100, name: "Root", level: 0, parentId: null },
      { id: 1, name: "New Parent", level: 1, parentId: 100 },
      { id: 5, name: "Moved Node", level: 0, parentId: null },
      { id: 6, name: "Child", level: 1, parentId: 5 },
      { id: 7, name: "Grandchild", level: 2, parentId: 6 },
    ]);

    const res = await fetch(`${base}/test-categories/5`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: 1 }),
    });

    expect(res.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "testCategories",
      "5",
      expect.objectContaining({ parentId: 1, level: 2 }),
      txClient,
    );
    // Descendant levels are applied with one set-based UPDATE.
    const levelUpdate = txClient.query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE test_categories"),
    );
    expect(levelUpdate).toBeTruthy();
    expect(levelUpdate[1][0]).toEqual([5, 6, 7]);
    expect(levelUpdate[1][1]).toEqual([2, 3, 4]);
  });

  it("rolls back a reparent if an assignment write fails and does not invalidate caches", async () => {
    const base = await startServer();
    mockCategoryGraph.mockResolvedValue([
      { id: 5, parentId: null },
      { id: 6, parentId: 5 },
    ]);
    const failure = new Error("Test fixture: assignment write failed");
    const query = txClient.query.getMockImplementation();
    txClient.query.mockImplementation(async (sql) => {
      if (sql.includes("INSERT INTO series_stage_categories")) throw failure;
      return query(sql);
    });
    let rejected;
    mockTransaction.mockImplementation(async (callback) => {
      try {
        return await callback(txClient);
      } catch (error) {
        rejected = error;
        throw error;
      }
    });

    const response = await fetch(`${base}/test-categories/5`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        parentId: null,
        testSeriesId: [7],
        seriesStageScopes: [{ seriesId: 7, stageId: 8 }],
      }),
    });
    expect(response.status).toBe(500);
    expect(rejected).toBe(failure);
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "testCategories",
      "5",
      expect.any(Object),
      txClient,
    );
    expect(txClient.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE test_categories AS tc"),
      [[5, 6], [0, 1], expect.any(String)],
    );
    expect(mockPoolQuery).not.toHaveBeenCalled();
    expect(mockInvalidateCache).not.toHaveBeenCalled();
  });

  it("does not free a deleted slug outside the create transaction", async () => {
    const base = await startServer();
    txClient.query
      .mockResolvedValueOnce({ rows: [] }) // hierarchy lock
      .mockResolvedValueOnce({
        rows: [{ id: 4, slug: "reusable", is_deleted: true }],
      });
    mockInsertOne.mockRejectedValueOnce(
      new Error("Test fixture: insert failed"),
    );

    const response = await fetch(`${base}/test-categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Reusable" }),
    });
    expect(response.status).toBe(500);
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(txClient.query).toHaveBeenCalledWith(
      "UPDATE test_categories SET slug = $1 WHERE id = $2",
      [expect.stringContaining("reusable-deleted-4-"), 4],
    );
    expect(mockInsertOne).toHaveBeenCalledWith(
      "testCategories",
      expect.objectContaining({ slug: "reusable" }),
      txClient,
    );
    expect(mockPoolQuery).not.toHaveBeenCalled();
    expect(mockInvalidateCache).not.toHaveBeenCalled();
  });

  it("DELETE /exam-categories/:id runs inside transaction and invalidates admin-test-series-list", async () => {
    const base = await startServer();
    mockFindById.mockResolvedValueOnce({
      id: 4,
      slug: "ssc",
      categoryId: "ssc",
    });

    const res = await fetch(`${base}/exam-categories/4`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(txClient.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE test_series SET _orphaned = true"),
      [4, "ssc", "4"],
    );
    expect(mockSoftDelete).toHaveBeenCalledWith(
      "examCategories",
      "4",
      1,
      expect.any(Object),
    );
    expect(mockInvalidateCache).toHaveBeenCalledWith("exam-categories");
    expect(mockInvalidateCache).toHaveBeenCalledWith("admin-test-series-list");
  });
});
