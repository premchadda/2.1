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
const mockReadQuery = jest.fn();
const mockSessionQuery = jest.fn();
const mockRelease = jest.fn();
const mockFindById = jest.fn();
const mockFind = jest.fn();
let authUser = null;

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  readQuery: (...args) => mockReadQuery(...args),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: (...args) => mockQuery(...args),
      connect: async () => ({ query: mockSessionQuery, release: mockRelease }),
    },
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
    mockReadQuery.mockResolvedValue({ rows: [proVideoRow] });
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
    mockReadQuery.mockResolvedValue({ rows: [freeVideoRow] });
    const res = await getVideo(8);
    const body = await res.json();
    expect(body.data.isPro).toBe(false);
    expect(body.data.isLocked).toBe(false);
    expect(body.data.videoUrl).toBe("https://cdn.example/pro.mp4");
  });

  const post = (path, payload) =>
    fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

  it("keeps guest progress off the server and out of other requests", async () => {
    const written = await post("/8/activity", {
      sessionId: "fixture-session",
      lastTimestamp: 32,
      totalTimeSpent: 12,
    });
    expect(written.status).toBe(200);
    const nextRequest = await fetch(`${baseUrl}/8/progress`);
    const map = await fetch(`${baseUrl}/user/progress-map`);
    expect((await nextRequest.json()).data).toEqual({
      lastTimestamp: 0,
      totalTimeSpent: 0,
    });
    expect((await map.json()).data).toEqual({});
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockSessionQuery).not.toHaveBeenCalled();
  });

  it("drops a stale authenticated beacon after an account switch", async () => {
    authUser = { id: 3 };
    const res = await post("/8/activity", {
      expectedUserId: 2,
      sessionId: "fixture-session",
      totalTimeSpent: 12,
    });
    expect(res.status).toBe(409);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockSessionQuery).not.toHaveBeenCalled();
  });

  it("updates persisted watch time using a database-relative increment", async () => {
    authUser = { id: 3 };
    mockQuery.mockResolvedValue({
      rows: [
        {
          video_id: "8",
          last_timestamp: "35",
          total_time_spent: "73",
          updated_at: 12345,
        },
      ],
    });
    const res = await post("/8/progress", {
      lastTimestamp: 35,
      totalTimeSpent: 3,
    });
    expect(res.status).toBe(200);
    expect((await res.json()).data.totalTimeSpent).toBe(73);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain(
      "COALESCE(video_progress.total_time_spent, 0) + EXCLUDED.total_time_spent",
    );
    expect(params).toEqual([3, "8", 35, 3]);
  });

  it("deduplicates repeated activity batches using persisted session state", async () => {
    authUser = { id: 3 };
    mockSessionQuery.mockImplementation(async (sql) => {
      if (sql.includes("FOR UPDATE"))
        return {
          rows: [
            {
              video_id: "8",
              last_timestamp: "45",
              total_time_spent: "75",
              updated_at: 12345,
            },
          ],
        };
      if (sql.includes("SELECT total_time_spent, last_sequence"))
        return {
          rows: [{ total_time_spent: "15", last_sequence: "3" }],
        };
      return { rows: [] };
    });

    const res = await post("/8/activity", {
      sessionId: "fixture-session",
      batchSequence: 3,
      lastTimestamp: 45,
      totalTimeSpent: 15,
    });
    expect(res.status).toBe(200);
    expect((await res.json()).data.totalTimeSpent).toBe(75);
    const allSql = mockSessionQuery.mock.calls.map(([sql]) => sql);
    expect(allSql[0]).toBe("BEGIN");
    expect(allSql.some((sql) => sql.includes("FOR UPDATE"))).toBe(true);
    expect(
      allSql.some((sql) => sql.includes("UPDATE video_progress SET")),
    ).toBe(false);
    expect(allSql.at(-1)).toBe("COMMIT");
    expect(mockRelease).toHaveBeenCalled();
  });

  it("accrues only a newer session batch's incremental watch time", async () => {
    authUser = { id: 3 };
    mockSessionQuery.mockImplementation(async (sql) => {
      if (sql.includes("SELECT total_time_spent, last_sequence"))
        return {
          rows: [{ total_time_spent: "15", last_sequence: "3" }],
        };
      if (sql.includes("UPDATE video_progress SET"))
        return {
          rows: [
            {
              video_id: "8",
              last_timestamp: "20",
              total_time_spent: "80",
              updated_at: 12345,
            },
          ],
        };
      return { rows: [] };
    });
    const res = await post("/8/activity", {
      sessionId: "fixture-session",
      batchSequence: 4,
      lastTimestamp: 20,
      totalTimeSpent: 20,
    });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({
      totalTimeSpent: 80,
      lastTimestamp: 20,
    });
    expect(
      mockSessionQuery.mock.calls.find(([sql]) =>
        sql.includes("UPDATE video_progress SET"),
      )[1],
    ).toEqual([3, "8", true, 20, 5]);
  });

  it("returns 404 for inactive videos", async () => {
    mockReadQuery.mockResolvedValue({
      rows: [{ ...proVideoRow, is_active: false }],
    });
    const res = await getVideo();
    expect(res.status).toBe(404);
  });
});
