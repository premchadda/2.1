import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

const mockExecFile = jest.fn();
const mockInsert = jest.fn();
const mockFindById = jest.fn();
const mockQuery = jest.fn();

jest.unstable_mockModule("child_process", () => ({ execFile: mockExecFile }));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { insertOne: mockInsert, findById: mockFindById },
    pool: { query: mockQuery },
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
  admin: (_req, _res, next) => next(),
  clearAuthCaches: jest.fn(),
}));
jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    invalidateAdminPermissionsCache: jest.fn(),
  }),
);
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(async () => {}),
  clearAllResponseCaches: jest.fn(async () => {}),
}));
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const { default: router } = await import("../api/routes/admin-backups.js");
const routeHandler = (path) =>
  router.stack
    .find((layer) => layer.route?.path === path && layer.route.methods.post)
    .route.stack.at(-1).handle;

const makeResponse = () => {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
};

describe("admin backup fail-safe paths", () => {
  let previousUrl;
  beforeEach(() => {
    jest.clearAllMocks();
    previousUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL =
      "postgresql://fixture:" + "placeholder" + "@127.0.0.1:6543/synthetic";
  });
  afterEach(() => {
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  });

  it("never records a partial SQL export when pg_dump fails", async () => {
    mockExecFile.mockImplementation((_program, _args, _options, cb) =>
      cb(new Error("pg_dump unavailable")),
    );
    const res = makeResponse();
    await routeHandler("/")(
      { body: { name: "backup-safety-test" }, user: { id: 1 } },
      res,
    );
    expect(mockExecFile).toHaveBeenCalledTimes(1);
    expect(mockExecFile.mock.calls[0][0]).toBe("pg_dump");
    expect(mockInsert).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        code: "BACKUP_ARCHIVE_FAILED",
      }),
    );
  });

  it("invalid database URL never falls back to a default local socket", async () => {
    process.env.DATABASE_URL = "invalid";
    const res = makeResponse();
    await routeHandler("/")(
      { body: { name: "backup-safety-invalid-url" }, user: { id: 1 } },
      res,
    );
    expect(mockExecFile).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it("refuses to automatically restore previously generated unsafe SQL exports", async () => {
    mockFindById.mockResolvedValue({
      id: 42,
      isActive: true,
      status: "completed",
      format: "sql_export",
      fileName: "old.sql",
    });
    const res = makeResponse();
    await routeHandler("/:id/restore")(
      { params: { id: 42 }, user: { id: 1 } },
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "UNVERIFIED_BACKUP_FORMAT",
      }),
    );
    expect(mockExecFile).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
