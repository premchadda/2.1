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

const mockFind = jest.fn();
const mockFindById = jest.fn();
const mockFindOne = jest.fn();
const mockInsertOne = jest.fn();
const mockUpdateById = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      find: (...args) => mockFind(...args),
      findById: (...args) => mockFindById(...args),
      findOne: (...args) => mockFindOne(...args),
      insertOne: (...args) => mockInsertOne(...args),
      updateById: (...args) => mockUpdateById(...args),
      pool: { query: jest.fn() },
    },
    pool: { query: jest.fn() },
  }),
);

let authUser = { id: 1, name: "Alice", role: "user" };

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
  admin: (req, res, next) => {
    if (req.user?.role !== "admin") {
      return res
        .status(403)
        .json({ success: false, message: "Admin access required" });
    }
    next();
  },
  optionalAuth: (req, _res, next) => {
    if (authUser) req.user = authUser;
    next();
  },
}));

jest.unstable_mockModule("../middleware/htmlSanitizer.js", () => ({
  sanitizeUserContent: () => (_req, _res, next) => next(),
}));

jest.unstable_mockModule(
  "../middleware/featureAvailability.middleware.js",
  () => {
    const available = () => (_req, _res, next) => next();
    return { requireFeatureAvailable: available, default: available };
  },
);

jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const { default: communityRouter } = await import("../api/routes/community.js");

let server;
let baseUrl;

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use("/api/community", communityRouter);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  baseUrl = `http://127.0.0.1:${port}/api/community`;
}

async function stopServer() {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
}

function mockPostInGroup({ groupPublic, members = [7] }) {
  mockFindById.mockImplementation(async (collection) => {
    if (collection === "communityPosts") {
      return { id: 5, groupId: 3, isActive: true };
    }
    if (collection === "communityGroups") {
      return {
        id: 3,
        isPublic: groupPublic,
        isActive: true,
        members,
      };
    }
    return null;
  });
}

describe("Community group membership access", () => {
  beforeEach(async () => {
    jest.resetAllMocks();
    authUser = { id: 1, name: "Alice", role: "user" };
    await startServer();
  });

  afterEach(async () => {
    await stopServer();
  });

  it("hides private groups and their posts from the public overview", async () => {
    authUser = null;
    mockFind.mockImplementation(async (collection) => {
      if (collection === "communityGroups") {
        return [
          { id: 1, isPublic: true, members: [] },
          { id: 2, isPublic: false, members: [7] },
        ];
      }
      return [
        { id: 11, groupId: 1 },
        { id: 12, groupId: 2 },
      ];
    });

    const res = await fetch(baseUrl);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.groups.map((g) => g.id)).toEqual([1]);
    expect(body.data.posts.map((p) => p.id)).toEqual([11]);
    expect(body.data.stats.totalGroups).toBe(1);
    expect(body.data.stats.totalPosts).toBe(1);
  });

  it("returns 401 when an anonymous visitor reads comments on a private group post", async () => {
    authUser = null;
    mockPostInGroup({ groupPublic: false });

    const res = await fetch(`${baseUrl}/posts/5/comments`);

    expect(res.status).toBe(401);
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("returns 403 for an authenticated non-member reading private group comments", async () => {
    mockPostInGroup({ groupPublic: false });

    const res = await fetch(`${baseUrl}/posts/5/comments`);

    expect(res.status).toBe(403);
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("blocks non-member comments on a private group post", async () => {
    mockPostInGroup({ groupPublic: false });

    const res = await fetch(`${baseUrl}/posts/5/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Sneaky comment" }),
    });

    expect(res.status).toBe(403);
    expect(mockInsertOne).not.toHaveBeenCalled();
  });

  it("blocks non-member votes on a private group post", async () => {
    mockPostInGroup({ groupPublic: false });

    const res = await fetch(`${baseUrl}/posts/5/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voteType: "upvote" }),
    });

    expect(res.status).toBe(403);
    expect(mockUpdateById).not.toHaveBeenCalled();
  });

  it("keeps public group comments readable for anonymous visitors", async () => {
    authUser = null;
    mockPostInGroup({ groupPublic: true });
    mockFind.mockResolvedValueOnce([
      { id: 21, postId: 5, content: "Public comment" },
    ]);

    const res = await fetch(`${baseUrl}/posts/5/comments`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toHaveLength(1);
  });

  it("lets a private group member read its post comments", async () => {
    mockPostInGroup({ groupPublic: false, members: [1] });
    mockFind.mockResolvedValueOnce([
      { id: 22, postId: 5, content: "Members only" },
    ]);

    const res = await fetch(`${baseUrl}/posts/5/comments`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toHaveLength(1);
  });
});
