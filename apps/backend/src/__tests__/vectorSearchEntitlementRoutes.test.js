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

const mockSemanticSearch = jest.fn();
const mockFindSimilar = jest.fn();
const mockFindByDescription = jest.fn();
let authUser = { id: 2, role: "user" };

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = authUser;
    next();
  },
  admin: (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../middleware/origin.middleware.js", () => ({
  restrictAdminOrigin: (_req, _res, next) => next(),
  validateAdminApiKey: (_req, _res, next) => next(),
}));
jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    loadAdminPermissions: (_req, _res, next) => next(),
    requireAdminPermission: (_req, _res, next) => next(),
  }),
);
jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  auditMiddleware: () => (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../middleware/aiRateLimiter.js", () => ({
  aiRateLimiter: (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../modules/ai/aiMentor.routes.js", () => ({
  checkTokenBudget: async () => true,
  estimateTokens: () => 1,
}));
jest.unstable_mockModule("../modules/search/vectorSearch.service.js", () => ({
  default: {
    semanticSearch: (...args) => mockSemanticSearch(...args),
    findSimilar: (...args) => mockFindSimilar(...args),
    findByDescription: (...args) => mockFindByDescription(...args),
  },
}));

const { default: vectorSearchRouter } =
  await import("../modules/search/vectorSearch.routes.js");

describe("vector search routes pass Pro entitlement to the service", () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/search/vector", vectorSearchRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/search/vector`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authUser = { id: 2, role: "user" };
    mockSemanticSearch.mockResolvedValue([]);
    mockFindSimilar.mockResolvedValue([]);
    mockFindByDescription.mockResolvedValue([]);
  });

  const post = (path, body) =>
    fetch(baseUrl + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("passes canAccessPro=false for a free learner on /semantic", async () => {
    const res = await post("/semantic", { query: "integration" });
    expect(res.status).toBe(200);
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      "integration",
      expect.objectContaining({ canAccessPro: false }),
    );
  });

  it("passes canAccessPro=true for a Pro learner on /semantic", async () => {
    authUser = { id: 3, role: "user", isProUser: true };
    const res = await post("/semantic", { query: "integration" });
    expect(res.status).toBe(200);
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      "integration",
      expect.objectContaining({ canAccessPro: true }),
    );
  });

  it("passes canAccessPro=true for an admin on /semantic", async () => {
    authUser = { id: 1, role: "admin" };
    await post("/semantic", { query: "integration" });
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      "integration",
      expect.objectContaining({ canAccessPro: true, isAdmin: true }),
    );
  });

  it("passes canAccessPro=false for a free learner on /similar/:questionId", async () => {
    const res = await fetch(`${baseUrl}/similar/42`);
    expect(res.status).toBe(200);
    expect(mockFindSimilar).toHaveBeenCalledWith(
      "42",
      expect.objectContaining({ canAccessPro: false }),
    );
  });

  it("passes canAccessPro=false for a free learner on /by-description", async () => {
    const res = await post("/by-description", { description: "integration" });
    expect(res.status).toBe(200);
    expect(mockFindByDescription).toHaveBeenCalledWith(
      "integration",
      expect.objectContaining({ canAccessPro: false }),
    );
  });
});
