import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import express from "express";
import http from "http";

const mockPoolQuery = jest.fn();
const mockPoolConnect = jest.fn();
const mockInvalidateCache = jest.fn(async () => {});

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getWritePool: () => ({
    query: (...args) => mockPoolQuery(...args),
    connect: (...args) => mockPoolConnect(...args),
  }),
  getReadPool: () => ({
    query: (...args) => mockPoolQuery(...args),
  }),
  applyIdentityGucs: jest.fn(async () => {}),
  warmPools: jest.fn(async () => {}),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 1, role: "admin", isAdmin: true };
    // Lets individual tests exercise per-resource RBAC through the real
    // table-permission checks; absent header keeps the legacy bypass used by
    // the whitelist/history tests.
    const raw = req.headers["x-test-permissions"];
    if (typeof raw === "string") {
      req.user.permissions = raw ? raw.split(",") : [];
    }
    next();
  },
  admin: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: (...args) => mockInvalidateCache(...args),
}));

const { requireAdminPermission } =
  await import("../middleware/admin-permission.middleware.js");
const { dbHelpers } =
  await import("../infrastructure/database/postgres-helpers.js");
const { AttemptRepository } =
  await import("../modules/attempts/attempt.repository.js");
const trashRouter = (await import("../api/routes/admin-recycle-bin.js"))
  .default;
const {
  invalidateStudyCaches,
  invalidatePracticeCaches,
  registerStudyCacheReset,
  registerPracticeCacheReset,
} = await import("../utils/cache.js");

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function invokeApp(router, method, url, headers = {}) {
  const app = express();
  app.use(express.json());
  app.use(router);
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: url,
          method,
          agent: false,
          headers: { Connection: "close", ...headers },
        },
        (res) => {
          let data = "";
          res.on("data", (c) => (data += c));
          res.on("end", () => {
            server.closeAllConnections?.();
            server.close();
            try {
              resolve({ status: res.statusCode, body: JSON.parse(data) });
            } catch {
              resolve({ status: res.statusCode, body: data });
            }
          });
        },
      );
      req.on("error", (err) => {
        server.closeAllConnections?.();
        server.close();
        reject(err);
      });
      req.end();
    });
  });
}

describe("Phase 2A Foundation Fixes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("RBAC middleware hardening (P1-14)", () => {
    it("denies content:read and content:view on POST/PUT/DELETE mutations", () => {
      for (const method of ["POST", "PUT", "DELETE"]) {
        const req = {
          path: "/subjects",
          method,
          user: { id: 10, permissions: ["content:read", "content:view"] },
        };
        const res = makeRes();
        const next = jest.fn();
        requireAdminPermission(req, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(403);
      }
    });

    it("allows content:read on GET/HEAD/OPTIONS content paths", () => {
      for (const method of ["GET", "HEAD", "OPTIONS"]) {
        const req = {
          path: "/subjects",
          method,
          user: { id: 10, permissions: ["content:read"] },
        };
        const res = makeRes();
        const next = jest.fn();
        requireAdminPermission(req, res, next);
        expect(next).toHaveBeenCalledTimes(1);
      }
    });

    it("maps audit-logs->audit and Group 3/4/5 test endpoints->tests", () => {
      const cases = [
        ["/audit-logs", "GET", ["audit:view"], true],
        ["/audit-logs", "GET", ["content:view"], false],
        ["/test-categories", "POST", ["tests:create"], true],
        ["/exam-categories-list", "GET", ["tests:view"], true],
        ["/exam-seasons/1/rollover", "POST", ["tests:create"], true],
        ["/ai/generate-questions", "POST", ["tests:create"], true],
        ["/import/universal", "POST", ["tests:create"], true],
        ["/full-test/import", "POST", ["tests:create"], true],
      ];
      for (const [path, method, permissions, allowed] of cases) {
        const req = { path, method, user: { id: 11, permissions } };
        const res = makeRes();
        const next = jest.fn();
        requireAdminPermission(req, res, next);
        expect(next.mock.calls.length).toBe(allowed ? 1 : 0);
        if (!allowed) expect(res.statusCode).toBe(403);
      }
    });

    it("gates trash restore/purge by the underlying resource, not one coarse permission", () => {
      const cases = [
        // Listing requires view on at least one trashable resource.
        ["/trash", "GET", ["content:view"], true],
        ["/trash", "GET", ["tests:view"], true],
        ["/trash", "GET", ["settings:view"], false],
        // Restore maps the table alias to its owning resource + edit action.
        [
          "/trash/12/restore",
          "PUT",
          ["content:edit"],
          true,
          { table: "topics" },
        ],
        [
          "/trash/12/restore",
          "PUT",
          ["tests:edit"],
          false,
          { table: "topics" },
        ],
        [
          "/trash/12/restore",
          "PUT",
          ["content:view"],
          false,
          { table: "topics" },
        ],
        // Single purge maps to the owning resource + delete action.
        ["/trash/12", "DELETE", ["tests:delete"], true, { table: "tests" }],
        ["/trash/12", "DELETE", ["content:delete"], false, { table: "tests" }],
        // Emptying the bin is scoped per table by the router.
        ["/trash", "DELETE", ["tests:delete"], true],
        ["/trash", "DELETE", ["settings:delete"], false],
      ];
      for (const [path, method, permissions, allowed, query] of cases) {
        const req = { path, method, query, user: { id: 15, permissions } };
        const res = makeRes();
        const next = jest.fn();
        requireAdminPermission(req, res, next);
        expect(next.mock.calls.length).toBe(allowed ? 1 : 0);
        if (!allowed) expect(res.statusCode).toBe(403);
      }
    });

    it("resolves req.baseUrl mounts for out-of-admin routers", () => {
      const lbReq = {
        baseUrl: "/api/leaderboards/admin",
        path: "/list",
        method: "GET",
        user: { id: 12, permissions: ["analytics:view"] },
      };
      const nextLb = jest.fn();
      requireAdminPermission(lbReq, makeRes(), nextLb);
      expect(nextLb).toHaveBeenCalledTimes(1);

      const enrReq = {
        baseUrl: "/api/enrollments",
        path: "/admin/list",
        method: "GET",
        user: { id: 12, permissions: ["users:view"] },
      };
      const nextEnr = jest.fn();
      requireAdminPermission(enrReq, makeRes(), nextEnr);
      expect(nextEnr).toHaveBeenCalledTimes(1);

      const qbReq = {
        baseUrl: "/api/question-builder",
        path: "/ai-generate",
        method: "POST",
        user: { id: 12, permissions: ["content:create"] },
      };
      const resQb = makeRes();
      const nextQb = jest.fn();
      requireAdminPermission(qbReq, resQb, nextQb);
      expect(nextQb).not.toHaveBeenCalled();
      expect(resQb.statusCode).toBe(403);
    });

    it("allows cross-group dropdown GETs for tests or content readers while scoping writes", () => {
      // content:view can GET /tests, /stages, /exam-categories
      for (const p of ["/tests", "/quizzes", "/stages", "/exam-categories"]) {
        const next = jest.fn();
        requireAdminPermission(
          {
            path: p,
            method: "GET",
            user: { id: 13, permissions: ["content:view"] },
          },
          makeRes(),
          next,
        );
        expect(next).toHaveBeenCalledTimes(1);

        // but cannot POST /tests or /stages
        const resMut = makeRes();
        const nextMut = jest.fn();
        requireAdminPermission(
          {
            path: p,
            method: "POST",
            user: { id: 13, permissions: ["content:view"] },
          },
          resMut,
          nextMut,
        );
        expect(nextMut).not.toHaveBeenCalled();
        expect(resMut.statusCode).toBe(403);
      }

      // tests:view can GET /subjects, /chapters, /topics, /subtopics, /passages
      for (const p of [
        "/subjects",
        "/chapters",
        "/topics",
        "/subtopics",
        "/passages",
      ]) {
        const next = jest.fn();
        requireAdminPermission(
          {
            path: p,
            method: "GET",
            user: { id: 14, permissions: ["tests:view"] },
          },
          makeRes(),
          next,
        );
        expect(next).toHaveBeenCalledTimes(1);

        const resMut = makeRes();
        const nextMut = jest.fn();
        requireAdminPermission(
          {
            path: p,
            method: "POST",
            user: { id: 14, permissions: ["tests:create"] },
          },
          resMut,
          nextMut,
        );
        expect(nextMut).not.toHaveBeenCalled();
        expect(resMut.statusCode).toBe(403);
      }
    });
  });

  describe("PostgresHelpers (P0-07, P1-06)", () => {
    it("preserves leading underscore on _orphaned and _deleted_series_id in toCamel", () => {
      const row = dbHelpers.toCamel({
        id: 7,
        _orphaned: true,
        _deleted_series_id: 99,
        is_active: false,
      });
      expect(row._orphaned).toBe(true);
      expect(row._deletedSeriesId).toBe(99);
      expect(row.isActive).toBe(false);
    });

    it("strips virtual control flags in count() instead of emitting invalid WHERE columns", async () => {
      dbHelpers.clearColumnExistsCache();
      mockPoolQuery
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // columnExists("test_series", "is_active")
        .mockResolvedValueOnce({ rows: [{ count: 4 }] }); // COUNT(*)
      const total = await dbHelpers.count("testSeries", {
        includeInactive: true,
        include_inactive: true,
        includeDeleted: true,
        include_deleted: true,
        examCategoryId: 3,
      });
      expect(total).toBe(4);
      const countCall = mockPoolQuery.mock.calls.find(([sql]) =>
        String(sql).includes("COUNT(*)"),
      );
      const [sql, params] = countCall;
      expect(sql).not.toContain("include_inactive");
      expect(sql).not.toContain("include_deleted");
      expect(sql).toContain('"exam_category_id" = $1');
      expect(params).toEqual([3]);
    });
  });

  describe("Recycle Bin table whitelist & history guard (P0-06)", () => {
    it("maps logical 'topics' to physical 'subject_topics' on restore", async () => {
      const txClientQuery = jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: 12, subject_id: 2 }] })
        .mockResolvedValue({ rows: [] });
      jest
        .spyOn(dbHelpers, "columnExists")
        .mockImplementation(async (_t, col) =>
          ["is_deleted", "deleted_at", "is_active"].includes(col),
        );
      jest
        .spyOn(dbHelpers, "withTransaction")
        .mockImplementation(async (fn) => fn({ query: txClientQuery }));
      jest
        .spyOn(dbHelpers, "updateById")
        .mockResolvedValueOnce({ id: 12, subject_id: 2 });
      jest
        .spyOn(dbHelpers, "resequenceAndPrefixCurriculum")
        .mockResolvedValueOnce(undefined);

      const res = await invokeApp(
        trashRouter,
        "PUT",
        "/12/restore?table=topics",
      );
      expect(res.status).toBe(200);
      const [sql] = txClientQuery.mock.calls[0];
      expect(sql).toContain('FROM "subject_topics"');
      expect(sql).not.toContain('FROM "topics"');
    });

    it("enforces per-resource permissions on restore (content vs tests)", async () => {
      const txClientQuery = jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: 12, subject_id: 2 }] })
        .mockResolvedValue({ rows: [] });
      jest
        .spyOn(dbHelpers, "columnExists")
        .mockImplementation(async (_t, col) =>
          ["is_deleted", "deleted_at", "is_active"].includes(col),
        );
      jest
        .spyOn(dbHelpers, "withTransaction")
        .mockImplementation(async (fn) => fn({ query: txClientQuery }));
      jest
        .spyOn(dbHelpers, "updateById")
        .mockResolvedValueOnce({ id: 12, subject_id: 2 });
      jest
        .spyOn(dbHelpers, "resequenceAndPrefixCurriculum")
        .mockResolvedValueOnce(undefined);

      const allowed = await invokeApp(
        trashRouter,
        "PUT",
        "/12/restore?table=topics",
        { "x-test-permissions": "content:edit" },
      );
      expect(allowed.status).toBe(200);

      const denied = await invokeApp(
        trashRouter,
        "PUT",
        "/12/restore?table=tests",
        { "x-test-permissions": "content:edit" },
      );
      expect(denied.status).toBe(403);

      jest.restoreAllMocks();
    });

    it("rejects unknown table names cleanly with 400", async () => {
      const res = await invokeApp(
        trashRouter,
        "DELETE",
        `/12?table=${encodeURIComponent("users;DROP TABLE tests")}`,
      );
      expect(res.status).toBe(400);
    });

    it("blocks permanent purge of tests that have student attempts (409)", async () => {
      const txClientQuery = jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: 55 }] }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] }); // attempts check
      jest
        .spyOn(dbHelpers, "columnExists")
        .mockImplementation(async (_t, col) =>
          ["is_deleted", "deleted_at", "is_active"].includes(col),
        );
      jest
        .spyOn(dbHelpers, "withTransaction")
        .mockImplementation(async (fn) => fn({ query: txClientQuery }));

      const res = await invokeApp(trashRouter, "DELETE", "/55?table=tests");
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/student attempts/i);
    });
  });

  describe("AttemptRepository.saveAnswers UUID safety", () => {
    it("never binds integer option indices into uuid column selected_option_id", async () => {
      const repo = new AttemptRepository();
      const execSpy = jest
        .spyOn(repo, "executeRaw")
        .mockResolvedValue({ rowCount: 1 });

      const validUuid = "550e8400-e29b-41d4-a716-446655440000";
      await repo.saveAnswers(101, [
        {
          questionId: 501,
          selectedOptionId: 2,
          isCorrect: true,
          timeSpent: 12,
        },
        { questionId: 502, selectedOptionId: validUuid, selectedOption: 1 },
      ]);

      expect(execSpy).toHaveBeenCalledTimes(2);
      const [insertSql, insertParams] = execSpy.mock.calls[1];
      expect(insertSql).toContain("::uuid");
      // Row 1: integer option -> selected_option_id = null, selected_option = 2
      expect(insertParams[2]).toBeNull();
      expect(insertParams[3]).toBe(2);
      // Row 2: UUID option -> selected_option_id = validUuid, selected_option = 1
      expect(insertParams[12]).toBe(validUuid);
      expect(insertParams[13]).toBe(1);
    });
  });

  describe("Shared cache invalidation helpers (P1-04)", () => {
    it("clears both registered in-memory caches and responseCache namespaces", async () => {
      const studyReset = jest.fn();
      const practiceReset = jest.fn();
      registerStudyCacheReset(studyReset);
      registerPracticeCacheReset(practiceReset);

      await invalidateStudyCaches();
      await invalidatePracticeCaches();

      expect(studyReset).toHaveBeenCalledTimes(1);
      expect(practiceReset).toHaveBeenCalledTimes(1);
      expect(mockInvalidateCache).toHaveBeenCalledWith("study-materials");
      expect(mockInvalidateCache).toHaveBeenCalledWith("practice-tree");
    });
  });
});
