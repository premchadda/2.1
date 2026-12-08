import { jest, describe, it, expect, beforeEach } from "@jest/globals";

/**
 * Regression coverage for tracker issue #140.
 *
 * Duplicating a test must re-link the SAME question bank rows through
 * test_questions (with new order/marks/section placement), never clone rows
 * into the questions table: a clone forks question identity so edits to the
 * copy never reach the original bank row.
 */

const mockFindByIdentifier = jest.fn();
const mockWithTransaction = jest.fn();
const mockLogAuditEvent = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: jest.fn() },
    execSavepoint: jest.fn(),
    dbHelpers: {
      withTransaction: (...args) => mockWithTransaction(...args),
      toCamel: (row) => row,
    },
  }),
);

jest.unstable_mockModule("../data/models/index.js", () => ({
  Test: {
    findByIdentifier: (...args) => mockFindByIdentifier(...args),
  },
}));

jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  logAuditEvent: (...args) => mockLogAuditEvent(...args),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
  admin: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(),
}));

const { default: adminTestsRouter } =
  await import("../api/routes/admin-tests.js");

const getRouteHandler = (path, method) => {
  const layer = adminTestsRouter.stack.find(
    (l) =>
      l.route &&
      l.route.path === path &&
      l.route.methods &&
      l.route.methods[method],
  );
  if (!layer) {
    throw new Error(
      `Route handler not found for ${method.toUpperCase()} ${path}`,
    );
  }
  return layer.route.stack.slice(-1)[0].handle;
};

const makeRes = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(data) {
    this.body = data;
    return this;
  },
});

const COPY_COLUMNS = {
  tests: [
    "title",
    "slug",
    "status",
    "is_active",
    "is_live",
    "is_coming_soon",
    "version",
    "metadata",
  ],
  test_sections: ["name", "test_id", "display_order"],
};

describe("admin test duplication re-links bank questions (#140)", () => {
  let queries;
  let client;

  beforeEach(() => {
    jest.clearAllMocks();
    queries = [];

    client = {
      query: jest.fn(async (sql, params = []) => {
        queries.push({ sql, params });

        if (/information_schema\.columns/.test(sql)) {
          return {
            rows: (COPY_COLUMNS[params[0]] || []).map((column_name) => ({
              column_name,
            })),
          };
        }
        if (/INSERT INTO tests\b/.test(sql)) return { rows: [{ id: 99 }] };
        if (/SELECT id FROM test_sections/.test(sql)) {
          return { rows: [{ id: 7 }] };
        }
        if (/INSERT INTO test_sections\b/.test(sql)) {
          return { rows: [{ id: 70 }] };
        }
        if (/FROM questions q/.test(sql)) {
          return {
            rows: [
              {
                id: 101,
                placement_number: 1,
                placement_order: 1,
                placement_section_id: 7,
                placement_marks: 2,
                placement_negative_marks: 0.5,
              },
              {
                id: 102,
                placement_number: 2,
                placement_order: 2,
                placement_section_id: 7,
                placement_marks: 4,
                placement_negative_marks: 1,
              },
            ],
          };
        }
        if (/INSERT INTO test_questions/.test(sql)) return { rows: [] };

        throw new Error(`Unexpected SQL in duplicate handler: ${sql}`);
      }),
    };

    mockFindByIdentifier.mockResolvedValue({
      id: 5,
      title: "SSC CGL Mock 1",
      slug: "ssc-cgl-mock-1",
    });
    mockWithTransaction.mockImplementation(async (callback) =>
      callback(client),
    );
    mockLogAuditEvent.mockResolvedValue(undefined);
  });

  it("creates a new test and links the same question ids instead of cloning questions", async () => {
    const handler = getRouteHandler("/tests/:id/duplicate", "post");
    const req = {
      params: { id: "5" },
      body: {},
      query: {},
      headers: {},
      user: { id: 1, email: "admin@example.com", name: "Admin" },
      method: "POST",
      originalUrl: "/api/admin/tests/5/duplicate",
    };
    const res = makeRes();

    await handler(req, res);

    expect(res.statusCode).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.newTestId).toBe(99);

    // Never clones a question row into the bank.
    expect(queries.some(({ sql }) => /INSERT INTO questions\b/.test(sql))).toBe(
      false,
    );

    const junctionInserts = queries.filter(({ sql }) =>
      /INSERT INTO test_questions/.test(sql),
    );
    expect(junctionInserts).toHaveLength(2);
    expect(junctionInserts.map(({ params }) => params[1])).toEqual([101, 102]);
    // Section placement is remapped to the duplicated section, order/marks kept.
    expect(junctionInserts.map(({ params }) => params[2])).toEqual([70, 70]);
    expect(junctionInserts.map(({ params }) => params[5])).toEqual([2, 4]);
  });
});
