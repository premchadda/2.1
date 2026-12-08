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

/**
 * Regression tests for tracker issues #60 and #63.
 *
 * #60 - the standalone section PUT/POST routes must never forward the raw
 *       request body: only allowlisted fields may reach the repository, and
 *       unknown properties must be rejected with 400.
 * #63 - DELETE /api/sections/:id must trash exactly that section. The old bug
 *       passed the section id to unlinkFromTest(testId), which unlinked every
 *       section of a test whose id collided with the section id.
 */

const mockPoolQuery = jest.fn();
const mockFindById = jest.fn();
const mockUpdateById = jest.fn();
const mockInsertOne = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
    dbHelpers: {
      findById: (...args) => mockFindById(...args),
      updateById: (...args) => mockUpdateById(...args),
      insertOne: (...args) => mockInsertOne(...args),
    },
  }),
);

jest.unstable_mockModule("../middleware/origin.middleware.js", () => ({
  restrictAdminOrigin: (_req, _res, next) => next(),
  validateAdminApiKey: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 1, role: "admin" };
    next();
  },
  admin: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/csrf.middleware.js", () => ({
  validateCsrfToken: (_req, _res, next) => next(),
}));

jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    loadAdminPermissions: (_req, _res, next) => next(),
    requireAdminPermission: (_req, _res, next) => next(),
  }),
);

jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  auditMiddleware: (_req, _res, next) => next(),
}));

const { default: sectionRoutes } =
  await import("../modules/sections/section.routes.js");

let server;
let base;

// In-memory test_sections rows. Section id 7 deliberately collides with the id
// of the test that owns sections 7, 8 and 9.
let sections;

const fakePoolQuery = async (sql, params = []) => {
  if (/UPDATE test_sections/.test(sql) && /SET is_active = false/.test(sql)) {
    const row = sections.find(
      (s) => s.id === Number(params[0]) && !s.is_deleted,
    );
    if (!row) return { rows: [] };
    row.is_active = false;
    row.is_deleted = true;
    return { rows: [{ ...row }] };
  }
  if (/UPDATE test_sections/.test(sql) && /SET is_active = true/.test(sql)) {
    const row = sections.find(
      (s) => s.id === Number(params[0]) && s.is_deleted,
    );
    if (!row) return { rows: [] };
    row.is_active = true;
    row.is_deleted = false;
    return { rows: [{ ...row }] };
  }
  if (/UPDATE test_sections/.test(sql) && /SET test_id = NULL/.test(sql)) {
    // The buggy path: unlink every section belonging to params[0].
    for (const s of sections) {
      if (s.test_id === params[0]) s.test_id = null;
    }
    return { rows: [] };
  }
  return { rows: [] };
};

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use("/api/sections", sectionRoutes);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}/api/sections`;
}

const jsonHeaders = { "Content-Type": "application/json" };

beforeEach(async () => {
  jest.clearAllMocks();
  sections = [
    { id: 7, test_id: 7, is_active: true, is_deleted: false },
    { id: 8, test_id: 7, is_active: true, is_deleted: false },
    { id: 9, test_id: 7, is_active: true, is_deleted: false },
  ];
  mockPoolQuery.mockImplementation(fakePoolQuery);
  mockFindById.mockResolvedValue({ id: 7, name: "Existing" });
  mockUpdateById.mockImplementation(async (collection, id, data) => ({
    id,
    ...data,
  }));
  mockInsertOne.mockImplementation(async (collection, data) => ({
    id: 99,
    ...data,
  }));
  await startServer();
});

afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
});

describe("standalone section input allowlist (#60)", () => {
  it("PUT rejects unknown properties and never calls updateById", async () => {
    const response = await fetch(`${base}/7`, {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({ name: "Renamed", test_id: 3, is_deleted: true }),
    });

    expect(response.status).toBe(400);
    expect((await response.json()).success).toBe(false);
    expect(mockUpdateById).not.toHaveBeenCalled();
  });

  it("PUT rejects an attempt to overwrite the row id", async () => {
    const response = await fetch(`${base}/7`, {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({ id: 999, name: "Renamed" }),
    });

    expect(response.status).toBe(400);
    expect(mockUpdateById).not.toHaveBeenCalled();
  });

  it("PUT forwards only allowlisted, normalized fields", async () => {
    const response = await fetch(`${base}/7`, {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({
        name: "Renamed",
        marksPerQuestion: 3,
        timeLimit: 600,
      }),
    });

    expect(response.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledTimes(1);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "test_sections",
      "7",
      { name: "Renamed", marks_per_question: 3, time_limit: 600 },
      null,
    );
  });

  it("POST rejects unknown properties and never inserts", async () => {
    const response = await fetch(base, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ name: "New section", test_id: 3 }),
    });

    expect(response.status).toBe(400);
    expect(mockInsertOne).not.toHaveBeenCalled();
  });

  it("POST inserts only allowlisted fields", async () => {
    const response = await fetch(base, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        name: "New section",
        difficulty: "hard",
        marksPerQuestion: 4,
      }),
    });

    expect(response.status).toBe(201);
    expect(mockInsertOne).toHaveBeenCalledTimes(1);
    const [collection, data] = mockInsertOne.mock.calls[0];
    expect(collection).toBe("test_sections");
    expect(data).toEqual(
      expect.objectContaining({
        name: "New section",
        difficulty: "hard",
        marksPerQuestion: 4,
      }),
    );
    expect(data).not.toHaveProperty("is_deleted");
  });
});

describe("section restore (#90)", () => {
  it("restores a trashed section through test_sections, not a generic trash lookup", async () => {
    sections[0].is_active = false;
    sections[0].is_deleted = true;

    const response = await fetch(`${base}/7/restore`, { method: "PUT" });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data.is_deleted).toBe(false);
    expect(sections.find((s) => s.id === 7).is_active).toBe(true);

    // The restore is scoped by section id and runs against test_sections.
    // The old bug delegated to dbHelpers.restoreFromTrash, whose hardcoded
    // collection list has no test_sections entry, so restore always 404'd.
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE test_sections"),
      ["7"],
    );
  });
});

describe("section delete id collision (#63)", () => {
  it("trashes only the addressed section, never every section of a colliding test", async () => {
    const response = await fetch(`${base}/7`, { method: "DELETE" });

    expect(response.status).toBe(200);
    expect((await response.json()).success).toBe(true);

    const byId = (id) => sections.find((s) => s.id === id);
    expect(byId(7).is_deleted).toBe(true);
    expect(byId(8).is_deleted).toBe(false);
    expect(byId(9).is_deleted).toBe(false);
    // The sections of test 7 must still belong to test 7.
    expect(byId(8).test_id).toBe(7);
    expect(byId(9).test_id).toBe(7);

    // The unlink-by-test-id statement must never run on a section delete.
    expect(
      mockPoolQuery.mock.calls.some(([sql]) => /SET test_id = NULL/.test(sql)),
    ).toBe(false);

    // The delete is scoped by section id and records the acting admin.
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("WHERE id = $1"),
      ["7", 1],
    );
  });
});
