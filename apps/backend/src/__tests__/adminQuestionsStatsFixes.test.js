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
const forwardPoolQuery = (sql, params, ...rest) =>
  mockPoolQuery(sql, Array.isArray(params) ? [...params] : params, ...rest);

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: forwardPoolQuery,
      connect: jest.fn(),
    },
    ensureTestSectionsSchema: jest.fn(),
    execSavepoint: jest.fn(),
    withTransaction: jest.fn(),
    dbHelpers: {
      pool: {
        query: forwardPoolQuery,
        connect: jest.fn(),
      },
      find: jest.fn(),
      findOne: jest.fn(),
      findById: jest.fn(),
      insertOne: jest.fn(),
      insertMany: jest.fn(),
      updateById: jest.fn(),
      softDelete: jest.fn(),
      toCamel: (row) => row,
    },
  }),
);

jest.unstable_mockModule("../data/models/index.js", () => ({
  Question: {
    findByIdentifier: jest.fn(),
    findById: jest.fn(),
  },
  Test: {
    findByIdentifier: jest.fn(),
    findById: jest.fn(),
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
  invalidateResponseCache: jest.fn(),
}));

jest.unstable_mockModule("../utils/cache.js", () => ({
  invalidatePracticeCaches: jest.fn(),
}));

jest.unstable_mockModule("../infrastructure/events/eventBus.js", () => ({
  emitBroadcastEvent: jest.fn(),
}));

jest.unstable_mockModule("../middleware/reviewLimiter.js", () => ({
  reviewSubmissionLimiter: (req, res, next) => next(),
}));

jest.unstable_mockModule("../services/core/moderationService.js", () => ({
  moderationService: {},
}));

jest.unstable_mockModule(
  "../modules/questions/questionDifficulty.service.js",
  () => ({
    predictQuestionDifficulty: jest.fn(),
  }),
);

jest.unstable_mockModule(
  "../modules/questions/questionBuilder.service.js",
  () => ({
    default: {},
  }),
);

jest.unstable_mockModule("../modules/questions/question.controller.js", () => ({
  default: express.Router(),
}));

jest.unstable_mockModule(
  "../modules/questions/questionRelationships.service.js",
  () => ({
    readQuestionRelationships: jest.fn(),
  }),
);

jest.unstable_mockModule(
  "../infrastructure/storage/storageProvider.js",
  () => ({
    resolveAssetAccessUrl: (asset) => asset?.url ?? null,
  }),
);

jest.unstable_mockModule("../infrastructure/storage/upload.js", () => ({
  memoryUpload: {
    single: () => (req, res, next) => next(),
    array: () => (req, res, next) => next(),
  },
}));

const { default: adminQuestionsRouter } =
  await import("../api/routes/admin-questions.js");

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use("/api/admin", adminQuestionsRouter);
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function getJson(baseUrl, path) {
  const res = await fetch(`${baseUrl}${path}`);
  const body = await res.json();
  return { status: res.status, body };
}

describe("admin-questions stats & list query fixes", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    mockPoolQuery.mockReset();
    ({ server, baseUrl } = await createTestServer());
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("filters soft-deleted questions out of both GET /api/admin/questions/stats queries", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            total_questions: 10,
            active_questions: 8,
            draft_questions: 2,
            mcq_questions: 9,
            practice_questions: 3,
            orphaned_questions: 1,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ category_name: "Math", count: 8 }],
      });

    const { status, body } = await getJson(
      baseUrl,
      "/api/admin/questions/stats",
    );

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(mockPoolQuery).toHaveBeenCalledTimes(2);

    const [overviewSql] = mockPoolQuery.mock.calls[0];
    const [categoriesSql] = mockPoolQuery.mock.calls[1];

    expect(overviewSql).toMatch(
      /WHERE\s+COALESCE\(is_deleted,\s*false\)\s*=\s*false/i,
    );
    expect(categoriesSql).toMatch(
      /WHERE\s+q\.is_active\s*=\s*true\s+AND\s+COALESCE\(q\.is_deleted,\s*false\)\s*=\s*false/i,
    );
  });

  it("uses a LATERAL LIMIT 1 join when includeFamily=true to avoid row fan-out", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ c: 1 }] })
      .mockResolvedValueOnce({
        rows: [{ id: 42, family_id: "fam-1", options: [] }],
      });

    const { status, body } = await getJson(
      baseUrl,
      "/api/admin/questions?includeFamily=true",
    );

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.pagination.totalCount).toBe(1);
    expect(body.data).toHaveLength(1);

    const [countSql] = mockPoolQuery.mock.calls[0];
    const [listSql] = mockPoolQuery.mock.calls[1];

    expect(countSql).not.toMatch(/question_variants/i);
    expect(listSql).toContain(
      "LEFT JOIN LATERAL (SELECT family_id FROM question_variants WHERE question_id = q.id ORDER BY id LIMIT 1) qv ON true",
    );
    expect(listSql).not.toContain(
      "LEFT JOIN question_variants qv ON qv.question_id = q.id",
    );
  });

  it("guards q.subject as numeric text when filtering by subjectId", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ c: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const { status, body } = await getJson(
      baseUrl,
      "/api/admin/questions?subjectId=7",
    );

    expect(status).toBe(200);
    expect(body.success).toBe(true);

    const [countSql, countParams] = mockPoolQuery.mock.calls[0];
    const [listSql, listParams] = mockPoolQuery.mock.calls[1];

    const expectedClause =
      "(q.subject_id = $1 OR (q.subject IS NOT NULL AND q.subject::text ~ '^[0-9]+$' AND q.subject::text::int = $1))";
    expect(countSql).toContain(expectedClause);
    expect(countParams).toEqual([7]);
    expect(listSql).toContain(expectedClause);
    expect(listParams).toEqual([7, 50, 0]);
  });
});
