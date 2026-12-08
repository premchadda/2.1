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
 * Regression coverage for tracker issue #89.
 *
 * Public study detail endpoints resolve a numeric id through
 * findEntityByIdentifier, which has no lifecycle filter of its own. The route
 * must reject inactive / soft-deleted subjects (and study materials whose
 * linked subject is inactive) after resolution instead of serving their
 * hierarchy.
 */

const mockFind = jest.fn();
const mockFindById = jest.fn();
const mockFindOne = jest.fn();
const mockFindByPublicId = jest.fn();
const mockPoolQuery = jest.fn();

const mockPool = { query: (...args) => mockPoolQuery(...args) };

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: mockPool,
    dbHelpers: {
      find: (...args) => mockFind(...args),
      findById: (...args) => mockFindById(...args),
      findOne: (...args) => mockFindOne(...args),
      findByPublicId: (...args) => mockFindByPublicId(...args),
      isValidPublicId: () => false,
      getTableName: (collection) => collection,
      toCamel: (row) => row,
      pool: mockPool,
    },
  }),
);

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  optionalAuth: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: { isPro: () => false },
}));

jest.unstable_mockModule("../utils/cache.js", () => ({
  registerStudyCacheReset: jest.fn(),
  invalidateStudyCaches: jest.fn(),
}));

const { default: studyRoutes } = await import("../api/routes/study.js");

let server;
let base;

const startServer = async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/study", studyRoutes);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}/api/study`;
};

beforeEach(async () => {
  jest.clearAllMocks();
  mockFind.mockResolvedValue([]);
  mockFindOne.mockResolvedValue(null);
  mockFindByPublicId.mockResolvedValue(null);
  mockFindById.mockResolvedValue(null);
  mockPoolQuery.mockResolvedValue({ rows: [] });
  await startServer();
});

afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
});

describe("public study detail subject visibility (#89)", () => {
  it("404s an inactive subject addressed by numeric id", async () => {
    mockFindById.mockImplementation(async (collection, id) =>
      collection === "subjects" && Number(id) === 5
        ? { id: 5, name: "Inactive Subject", is_active: false }
        : null,
    );

    const response = await fetch(`${base}/5`);
    expect(response.status).toBe(404);
  });

  it("404s a soft-deleted subject addressed by numeric id", async () => {
    mockFindById.mockImplementation(async (collection, id) =>
      collection === "subjects" && Number(id) === 5
        ? { id: 5, name: "Deleted Subject", is_active: true, is_deleted: true }
        : null,
    );

    const response = await fetch(`${base}/5/chapters`);
    expect(response.status).toBe(404);
  });

  it("404s a study material whose linked subject is inactive", async () => {
    mockFindById.mockImplementation(async (collection, id) => {
      if (collection === "studyMaterials" && Number(id) === 5) {
        return { id: 5, title: "Material", isActive: true, subject_id: 9 };
      }
      if (collection === "subjects" && Number(id) === 9) {
        return { id: 9, name: "Inactive Subject", is_active: false };
      }
      return null;
    });

    const response = await fetch(`${base}/5`);
    expect(response.status).toBe(404);
  });

  it("still serves an active subject addressed by numeric id", async () => {
    mockFindById.mockImplementation(async (collection, id) =>
      collection === "subjects" && Number(id) === 5
        ? { id: 5, name: "Math", slug: "math", isActive: true }
        : null,
    );

    const response = await fetch(`${base}/5`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data.id).toBe(5);
  });
});
