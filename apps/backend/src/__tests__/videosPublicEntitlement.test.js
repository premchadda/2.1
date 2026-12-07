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
const mockFind = jest.fn();
let authUser = null;

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockQuery(...args) },
    dbHelpers: {
      findById: (...args) => mockFindById(...args),
      find: (...args) => mockFind(...args),
    },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  optionalAuth: (req, _res, next) => {
    if (authUser) req.user = authUser;
    next();
  },
}));

jest.unstable_mockModule(
  "../middleware/featureAvailability.middleware.js",
  () => ({
    requireFeatureAvailable: () => (_req, _res, next) => next(),
  }),
);

const { default: videosRouter } =
  await import("../api/routes/videos-public.js");

const proVideoRow = {
  id: 7,
  title: "Pro Lecture",
  slug: "pro-lecture",
  description: "Premium content",
  thumbnail: "https://cdn.example/thumb.png",
  duration: "10:00",
  video_url: "https://cdn.example/pro.mp4",
  is_pro: true,
  is_active: true,
  is_deleted: false,
  fortspy_id: "fs_pro_7",
  fortspy_key: "super-secret-key",
  is_encrypted: true,
  encryption_type: "AES-256-CTR",
};

const freeVideoRow = {
  ...proVideoRow,
  id: 8,
  title: "Free Lecture",
  slug: "free-lecture",
  is_pro: false,
  fortspy_id: null,
  is_encrypted: false,
};

describe("GET /api/videos/:id Pro entitlement", () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/videos", videosRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/videos`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authUser = null;
    mockQuery.mockResolvedValue({ rows: [proVideoRow] });
  });

  const getVideo = (id = 7) => fetch(`${baseUrl}/${id}`);

  it("redacts the playable URL and FortSpy id from guests for Pro videos", async () => {
    const res = await getVideo();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.isPro).toBe(true);
    expect(body.data.isLocked).toBe(true);
    expect(body.data.requiresPro).toBe(true);
    expect(body.data.videoUrl).toBeNull();
    expect(body.data.url).toBeNull();
    expect(body.data.fortspyId).toBeNull();
    expect(JSON.stringify(body)).not.toContain("super-secret-key");
  });

  it("redacts the playable URL from authenticated free learners", async () => {
    authUser = { id: 2, role: "user" };
    const res = await getVideo();
    const body = await res.json();
    expect(body.data.isLocked).toBe(true);
    expect(body.data.videoUrl).toBeNull();
    expect(body.data.fortspyId).toBeNull();
  });

  it("serves the playable URL to entitled Pro learners", async () => {
    authUser = { id: 3, role: "user", isProUser: true };
    const res = await getVideo();
    const body = await res.json();
    expect(body.data.isLocked).toBe(false);
    expect(body.data.requiresPro).toBe(false);
    expect(body.data.videoUrl).toBe("https://cdn.example/pro.mp4");
    expect(body.data.fortspyId).toBe("fs_pro_7");
  });

  it("serves the playable URL to admins", async () => {
    authUser = { id: 1, role: "admin" };
    const res = await getVideo();
    const body = await res.json();
    expect(body.data.videoUrl).toBe("https://cdn.example/pro.mp4");
  });

  it("keeps free videos playable for guests", async () => {
    mockQuery.mockResolvedValue({ rows: [freeVideoRow] });
    const res = await getVideo(8);
    const body = await res.json();
    expect(body.data.isPro).toBe(false);
    expect(body.data.isLocked).toBe(false);
    expect(body.data.videoUrl).toBe("https://cdn.example/pro.mp4");
  });

  it("returns 404 for inactive videos", async () => {
    mockQuery.mockResolvedValue({
      rows: [{ ...proVideoRow, is_active: false }],
    });
    const res = await getVideo();
    expect(res.status).toBe(404);
  });
});
