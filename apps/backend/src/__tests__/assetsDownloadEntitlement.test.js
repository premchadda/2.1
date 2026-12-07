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
const mockFindById = jest.fn();
let authUser = null;

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockQuery(...args) },
    dbHelpers: { findById: (...args) => mockFindById(...args) },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => {
    if (!authUser) {
      return res
        .status(401)
        .json({ success: false, message: "Not authorized" });
    }
    req.user = authUser;
    next();
  },
}));

jest.unstable_mockModule(
  "../infrastructure/storage/storageProvider.js",
  () => ({
    resolveAssetAccessUrl: (asset) =>
      asset?.metadata?.signedUrl || asset?.url || null,
  }),
);

const { default: assetsRouter } = await import("../api/routes/assets.js");

const downloadUrl = (baseUrl, id = 7) => `${baseUrl}/${id}/download`;
const fetchDownload = (url) => fetch(url, { redirect: "manual" });

describe("GET /api/assets/:id/download entitlement", () => {
  let server;
  let baseUrl;
  const asset = {
    id: 7,
    isActive: true,
    category: "pdf",
    url: "https://cdn.example/paper.pdf",
    metadata: { signedUrl: "https://cdn.example/paper.pdf" },
  };

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/assets", assetsRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/assets`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authUser = { id: 2, role: "user" };
    mockFindById.mockResolvedValue(asset);
    mockQuery.mockResolvedValue({ rows: [] });
  });

  it("rejects anonymous callers with 401", async () => {
    authUser = null;
    const res = await fetchDownload(downloadUrl(baseUrl));
    expect(res.status).toBe(401);
  });

  it("denies a Pro asset to a free learner with 403", async () => {
    mockFindById.mockResolvedValue({ ...asset, isPro: true });
    const res = await fetchDownload(downloadUrl(baseUrl));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.requiresPro).toBe(true);
  });

  it("allows a Pro asset for a Pro learner via redirect", async () => {
    mockFindById.mockResolvedValue({ ...asset, isPro: true });
    authUser = { id: 3, role: "user", isProUser: true };
    const res = await fetchDownload(downloadUrl(baseUrl));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://cdn.example/paper.pdf");
  });

  it("denies an asset linked to a Pro test to a free learner", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          id: 5,
          is_pro: true,
          access_type: "PRO",
          is_free: false,
          type: "mock",
        },
      ],
    });
    const res = await fetchDownload(downloadUrl(baseUrl));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.requiresPro).toBe(true);
  });

  it("allows an asset linked to a Pro test for a Pro learner", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          id: 5,
          is_pro: true,
          access_type: "PRO",
          is_free: false,
          type: "mock",
        },
      ],
    });
    authUser = { id: 3, role: "user", isProUser: true };
    const res = await fetchDownload(downloadUrl(baseUrl));
    expect(res.status).toBe(302);
  });

  it("allows an asset linked to a free test for a free learner", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          id: 6,
          is_pro: false,
          access_type: "FREE",
          is_free: true,
          type: "mock",
        },
      ],
    });
    const res = await fetchDownload(downloadUrl(baseUrl));
    expect(res.status).toBe(302);
  });

  it("denies internal-category assets to non-admins", async () => {
    mockFindById.mockResolvedValue({ ...asset, category: "internal" });
    const res = await fetchDownload(downloadUrl(baseUrl));
    expect(res.status).toBe(403);
  });

  it("returns 404 for unknown asset ids", async () => {
    mockFindById.mockResolvedValue(null);
    const res = await fetchDownload(downloadUrl(baseUrl));
    expect(res.status).toBe(404);
  });
});
