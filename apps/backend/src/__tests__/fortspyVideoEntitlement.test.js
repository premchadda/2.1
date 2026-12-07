import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  beforeAll,
  afterAll,
} from "@jest/globals";
import express from "express";
import http from "http";

const mockQuery = jest.fn();
let authUser = null;

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockQuery(...args) },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    if (authUser) req.user = authUser;
    next();
  },
  admin: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/origin.middleware.js", () => ({
  restrictAdminOrigin: (_req, _res, next) => next(),
  validateAdminApiKey: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  auditMiddleware: () => (_req, _res, next) => next(),
}));

jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    loadAdminPermissions: (_req, _res, next) => next(),
    requireAdminPermission: (_req, _res, next) => next(),
  }),
);

jest.unstable_mockModule("../middleware/csrf.middleware.js", () => ({
  validateCsrfToken: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../infrastructure/storage/upload.js", () => ({
  createUploadMiddleware: () => ({
    single: () => (_req, _res, next) => next(),
  }),
}));

jest.unstable_mockModule("../services/fortspyService.js", () => ({
  fortskyService: {
    healthCheck: async () => true,
    getStreamUrl: (id, key) => `http://fortspy.test/stream/${id}?key=${key}`,
  },
}));

jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () => null,
  isRedisReady: () => false,
}));

const { default: fortspyRouter } = await import("../api/routes/fortspy.js");

const freeVideo = {
  is_pro: false,
  fortspy_key: "free-video-key",
  is_encrypted: true,
};
const proVideo = {
  is_pro: true,
  fortspy_key: "pro-video-key",
  is_encrypted: true,
};

describe("POST /api/fortspy/generate-stream-token video entitlement", () => {
  let server;
  let baseUrl;
  let videoRow;
  let subscriptionRows;

  beforeAll(async () => {
    process.env.JWT_SECRET = "test-jwt-secret";
    const app = express();
    app.use(express.json());
    app.use("/api/fortspy", fortspyRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/fortspy`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authUser = { id: 2, role: "user" };
    videoRow = proVideo;
    subscriptionRows = [];
    mockQuery.mockImplementation((sql) => {
      if (/FROM subscriptions/.test(sql)) {
        return Promise.resolve({ rows: subscriptionRows });
      }
      if (/fortspy_key/.test(sql)) {
        return Promise.resolve({ rows: videoRow ? [videoRow] : [] });
      }
      if (/SELECT is_pro FROM subject_videos/.test(sql)) {
        return Promise.resolve({
          rows: videoRow ? [{ is_pro: videoRow.is_pro }] : [],
        });
      }
      return Promise.resolve({ rows: [] });
    });
  });

  const requestToken = (videoId = "fs_video_1") =>
    fetch(`${baseUrl}/generate-stream-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ videoId }),
    });

  it("allows a video explicitly flagged non-Pro without any subscription", async () => {
    videoRow = freeVideo;
    const res = await requestToken();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(typeof body.data.token).toBe("string");
    expect(
      mockQuery.mock.calls.some(([sql]) => /FROM subscriptions/.test(sql)),
    ).toBe(false);
  });

  it("allows an admin for a Pro video", async () => {
    authUser = { id: 1, role: "admin" };
    const res = await requestToken();
    expect(res.status).toBe(200);
  });

  it("denies a Pro video when the user has no subscription", async () => {
    const res = await requestToken();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it("denies a Pro video when the only subscription is a test-series pass", async () => {
    subscriptionRows = [{ plan_type: "test_series" }];
    const res = await requestToken();
    expect(res.status).toBe(403);
  });

  it("denies a Pro video when the only subscription is a trial", async () => {
    subscriptionRows = [{ plan_type: "trial" }];
    const res = await requestToken();
    expect(res.status).toBe(403);
  });

  it("allows a Pro video when the user holds an active Pro Pass subscription", async () => {
    subscriptionRows = [{ plan_type: "pro_monthly" }];
    const res = await requestToken();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it("allows a Pro video for a user already resolved as Pro by EntitlementService", async () => {
    authUser = {
      id: 3,
      role: "user",
      isProUser: true,
      proExpiry: "2999-01-01T00:00:00Z",
    };
    const res = await requestToken();
    expect(res.status).toBe(200);
  });

  it("returns 404 for a video that is not registered in subject_videos", async () => {
    videoRow = null;
    subscriptionRows = [{ plan_type: "pro_yearly" }];
    const res = await requestToken();
    expect(res.status).toBe(404);
  });
});
