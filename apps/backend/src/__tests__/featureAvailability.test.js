import {
  jest,
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
} from "@jest/globals";
import express from "express";
import http from "http";

const mockGetComingSoonStatus = jest.fn();
const mockIsFeatureEnabled = jest.fn();
const mockGetFullSettings = jest.fn();
const mockLoggerWarn = jest.fn();
const mockFind = jest.fn();

jest.unstable_mockModule("../services/SettingsService.js", () => ({
  getComingSoonStatus: (...args) => mockGetComingSoonStatus(...args),
  isFeatureEnabled: (...args) => mockIsFeatureEnabled(...args),
  getFullSettings: (...args) => mockGetFullSettings(...args),
}));

jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: {
    warn: (...args) => mockLoggerWarn(...args),
    error: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  readQuery: jest.fn(),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      find: (...args) => mockFind(...args),
      findById: jest.fn(),
      findOne: jest.fn(),
      query: jest.fn(),
      insertOne: jest.fn(),
      updateById: jest.fn(),
      softDelete: jest.fn(),
      toCamel: (row) => row,
    },
    pool: { query: jest.fn(), connect: jest.fn() },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
  admin: (_req, _res, next) => next(),
  auth: (_req, _res, next) => next(),
  optionalAuth: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/htmlSanitizer.js", () => ({
  sanitizeUserContent: () => (_req, _res, next) => next(),
}));

jest.unstable_mockModule(
  "../infrastructure/websocket/websocketManager.js",
  () => ({ broadcastToRoom: jest.fn() }),
);

jest.unstable_mockModule("../services/core/studyMatchmakerService.js", () => ({
  findPeerMatches: jest.fn(),
  createQuizDuel: jest.fn(),
  submitDuelAnswer: jest.fn(),
  getDuelStatus: jest.fn(),
}));

const { requireFeatureAvailable } =
  await import("../middleware/featureAvailability.middleware.js");
const { default: videosRouter } =
  await import("../api/routes/videos-public.js");
const { default: currentAffairsPublicRouter } =
  await import("../api/routes/current-affairs-public.js");
const { default: currentAffairsRouter } =
  await import("../api/routes/currentAffairs.js");
const { default: communityRouter } = await import("../api/routes/community.js");
const { default: studyGroupsRouter } =
  await import("../api/routes/studyGroups.js");

let server;
let baseUrl;

const get = (path) => fetch(baseUrl + path);

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/videos", videosRouter);
  app.use("/api/current-affairs", currentAffairsPublicRouter);
  app.use("/api/current-affairs", currentAffairsRouter);
  app.use("/api/community", communityRouter);
  app.use("/api/study-groups", studyGroupsRouter);
  app.get(
    "/api/flag-content",
    requireFeatureAvailable(null, { featureKey: "contentFlag" }),
    (_req, res) => res.json({ success: true, data: "content" }),
  );
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetComingSoonStatus.mockResolvedValue({ enabled: false, config: {} });
  mockGetFullSettings.mockResolvedValue({ features: {} });
  mockIsFeatureEnabled.mockResolvedValue(true);
  mockFind.mockResolvedValue([]);
});

describe("requireFeatureAvailable guard", () => {
  it("denies with a stable minimal payload when the page is coming-soon", async () => {
    mockGetComingSoonStatus.mockResolvedValue({
      enabled: true,
      config: { title: "Videos" },
    });
    const res = await get("/api/videos");
    expect(res.status).toBe(423);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      code: "FEATURE_UNAVAILABLE",
      message: "This feature is currently unavailable.",
    });
    expect(body.data).toBeUndefined();
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("allows the request when the page is explicitly enabled or absent", async () => {
    mockGetComingSoonStatus.mockResolvedValue({ enabled: false, config: {} });
    const res = await get("/api/videos");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(mockFind).toHaveBeenCalled();
  });

  it("fails open when the settings store cannot be read", async () => {
    mockGetComingSoonStatus.mockRejectedValue(new Error("settings down"));
    const res = await get("/api/videos");
    expect(res.status).toBe(200);
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "[featureAvailability] settings unavailable; allowing request:",
      "settings down",
    );
  });

  it("denies only when a feature flag is explicitly configured false", async () => {
    mockGetFullSettings.mockResolvedValue({ features: { contentFlag: false } });
    mockIsFeatureEnabled.mockResolvedValue(false);
    const denied = await get("/api/flag-content");
    expect(denied.status).toBe(423);
    expect((await denied.json()).code).toBe("FEATURE_UNAVAILABLE");

    // Absent key: even though isFeatureEnabled() coerces it to false, the
    // guard treats "not configured" as allowed.
    mockGetFullSettings.mockResolvedValue({ features: {} });
    mockIsFeatureEnabled.mockResolvedValue(false);
    const allowed = await get("/api/flag-content");
    expect(allowed.status).toBe(200);

    mockGetFullSettings.mockResolvedValue({ features: { contentFlag: true } });
    mockIsFeatureEnabled.mockResolvedValue(true);
    const enabled = await get("/api/flag-content");
    expect(enabled.status).toBe(200);
  });
});

describe("content routers honour the admin availability setting", () => {
  const gatedEndpoints = [
    ["videos list", "/api/videos"],
    ["video detail", "/api/videos/42"],
    ["current affairs list", "/api/current-affairs"],
    ["current affairs detail alias", "/api/current-affairs/categories"],
    ["community overview", "/api/community"],
    ["community group posts", "/api/community/groups/1/posts"],
    ["study groups list", "/api/study-groups"],
    ["study group messages", "/api/study-groups/1/messages"],
  ];

  it.each(gatedEndpoints)(
    "returns FEATURE_UNAVAILABLE for %s while coming-soon",
    async (_name, path) => {
      mockGetComingSoonStatus.mockResolvedValue({ enabled: true, config: {} });
      const res = await get(path);
      expect(res.status).toBe(423);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.code).toBe("FEATURE_UNAVAILABLE");
      expect(body.data).toBeUndefined();
    },
  );

  it("uses the same page keys as the frontend for each content area", async () => {
    await get("/api/videos");
    await get("/api/current-affairs");
    await get("/api/community");
    await get("/api/study-groups");
    const keys = mockGetComingSoonStatus.mock.calls.map(([key]) => key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "videos",
        "currentAffairs",
        "doubtForum",
        "studyGroups",
      ]),
    );
  });
});
