import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import express from "express";
import { createImageOptimization } from "../middleware/imageOptimization.js";
import {
  createDerivativeCache,
  digest,
} from "../middleware/imageDerivativeCache.js";
import { guardAssetPath } from "../middleware/imagePath.js";

let root, uploads, disk, source;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "image-cache-test-"));
  uploads = path.join(root, "uploads");
  disk = path.join(root, "cache");
  await fs.mkdir(path.join(uploads, "images"), { recursive: true });
  source = path.join(uploads, "images", "photo.jpg");
  await sharp({
    create: { width: 2100, height: 1400, channels: 3, background: "#fe9966" },
  })
    .jpeg()
    .toFile(source);
});
afterEach(async () => fs.rm(root, { recursive: true, force: true }));
const request = (
  user = 1,
  query = { w: "1200" },
  url = "/images/photo.jpg",
) => ({ path: url, query, ...(user != null ? { user: { id: user } } : {}) });
const response = () => {
  const res = {
    set: jest.fn(),
    send: jest.fn(),
    status: jest.fn(),
    json: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
};
const run = async (middleware, req = request()) => {
  const res = response();
  await middleware(req, res, jest.fn());
  return res;
};
const create = (options = {}) =>
  createDerivativeCache({ directory: disk, memoryBytes: 0, ...options });

const isWin32 = process.platform === "win32";
// NTFS reports mode 0o40777 (no POSIX 0700 bits) and blocks unprivileged symlinks (EPERM);
// keep production security checks strict and run these POSIX-specific assertions on Unix/CI.
const itPosix = isWin32 ? it.skip : it;

describe("safe local image derivatives", () => {
  itPosix(
    "uses a persistent disk hit after a new cache instance; invalidates source edits, user and transform options",
    async () => {
      const firstSharp = jest.fn(sharp);
      const first = createImageOptimization({
        uploadsRoot: uploads,
        cache: create(),
        loadSharp: async () => firstSharp,
      });
      const miss = await run(first);
      const image = miss.send.mock.calls[0][0];
      expect((await sharp(image).metadata()).format).toBe("webp");
      expect((await sharp(image).metadata()).width).toBe(1200);
      expect(firstSharp).toHaveBeenCalledTimes(1);
      const newSharp = jest.fn(sharp);
      const second = createImageOptimization({
        uploadsRoot: uploads,
        cache: create(),
        loadSharp: async () => newSharp,
      });
      const hit = await run(second);
      expect(hit.send).toHaveBeenCalledWith(image);
      expect(newSharp).not.toHaveBeenCalled();
      expect(hit.set).toHaveBeenCalledWith(
        "Cache-Control",
        "private, no-store, must-revalidate",
      );
      await run(second, request(2));
      await run(second, request(1, { w: "800", format: "jpeg" }));
      expect(newSharp).toHaveBeenCalledTimes(2);
      await sharp({
        create: {
          width: 2100,
          height: 1400,
          channels: 3,
          background: "#118844",
        },
      })
        .jpeg()
        .toFile(source);
      const changed = await run(second);
      expect(changed.send.mock.calls[0][0]).not.toEqual(image);
      expect(newSharp).toHaveBeenCalledTimes(3);
      await fs.unlink(source);
      expect((await run(second)).send).not.toHaveBeenCalled();
    },
  );
  it("coalesces identical transforms without queueing distinct heavy jobs", async () => {
    const pending = [];
    const toBuffer = jest.fn(
      () => new Promise((resolve) => pending.push(resolve)),
    );
    const mockSharp = jest.fn(() => ({
      resize: jest.fn(),
      webp: jest.fn(),
      toBuffer,
    }));
    const middleware = createImageOptimization({
      uploadsRoot: uploads,
      cache: create({ directory: null }),
      loadSharp: async () => mockSharp,
    });
    const first = run(middleware);
    const duplicate = run(middleware);
    const second = run(middleware, request(2));
    for (let i = 0; i < 100 && pending.length < 2; i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    expect(pending).toHaveLength(2);
    const busy = await run(middleware, request(3));
    expect(busy.status).toHaveBeenCalledWith(503);
    pending.forEach((resolve) => resolve(Buffer.from("image")));
    const results = await Promise.all([first, duplicate, second]);
    for (const res of results)
      expect(res.send).toHaveBeenCalledWith(Buffer.from("image"));
    expect(mockSharp).toHaveBeenCalledTimes(2);
  });
  it("refuses unauthenticated, invalid, corrupt and oversized transform inputs; never caches them", async () => {
    const middleware = createImageOptimization({
      uploadsRoot: uploads,
      cache: create(),
    });
    expect((await run(middleware, request(null))).status).toHaveBeenCalledWith(
      401,
    );
    expect(
      (await run(middleware, request(1, {}, "/../outside.jpg"))).status,
    ).toHaveBeenCalledWith(400);
    await fs.writeFile(source, "not an image");
    expect((await run(middleware)).status).toHaveBeenCalledWith(422);
    await fs.truncate(source, 21 * 1024 * 1024);
    expect((await run(middleware)).status).toHaveBeenCalledWith(413);
    expect(await fs.readdir(disk)).toHaveLength(0);
  });
  itPosix(
    "detects corrupt cache files and prunes TTL, byte and count limits",
    async () => {
      const cache = create({ maxEntries: 2, diskBytes: 200, ttlMs: 1000 });
      const a = digest("a"),
        b = digest("b"),
        c = digest("c");
      await cache.put(a, Buffer.alloc(32, 1));
      await cache.put(b, Buffer.alloc(32, 2));
      await cache.put(c, Buffer.alloc(32, 3));
      expect(await fs.readdir(disk)).toHaveLength(2);
      expect(await cache.get(c)).toEqual(Buffer.alloc(32, 3));
      await fs.writeFile(path.join(disk, c + ".bin"), Buffer.alloc(96));
      expect(await cache.get(c)).toBeNull();
      const stale = new Date(Date.now() - 5000);
      for (const name of await fs.readdir(disk))
        await fs.utimes(path.join(disk, name), stale, stale);
      await cache.put(c, Buffer.alloc(32, 3));
      expect(await fs.readdir(disk)).toEqual([c + ".bin"]);
      expect(await cache.get("../x")).toBeNull();
      const memory = createDerivativeCache({
        directory: null,
        memoryBytes: 40,
        maxEntries: 2,
        ttlMs: 10,
        now: () => Date.now(),
      });
      await memory.put(a, Buffer.alloc(32, 1));
      await memory.put(b, Buffer.alloc(32, 2));
      expect(await memory.get(a)).toBeNull();
      expect(await memory.get(b)).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await memory.get(b)).toBeNull();
    },
  );
  it("disables disk cache under a served root and guards against an unavailable directory", async () => {
    const key = digest("safe");
    const inside = path.join(uploads, "cache");
    const cache = create({ directory: inside, forbiddenDirs: [uploads] });
    await cache.put(key, Buffer.from("result"));
    await expect(fs.stat(inside)).rejects.toMatchObject({ code: "ENOENT" });
    const fallback = create({ directory: source, memoryBytes: 100 });
    await fallback.put(key, Buffer.from("result"));
    expect(await fallback.get(key)).toEqual(Buffer.from("result"));
  });
  itPosix(
    "checks the same decoded path before auth, cache and raw static access",
    async () => {
      await fs.mkdir(path.join(uploads, "tests"));
      await fs.copyFile(
        source,
        path.join(uploads, "tests", "avatar_1_fake.jpg"),
      );
      await fs.copyFile(
        source,
        path.join(uploads, "images", "avatar_1_real.jpg"),
      );
      await fs.symlink(source, path.join(uploads, "escape.jpg"));
      await fs.writeFile(path.join(uploads, "public.txt"), "public");
      const app = express();
      app.use(
        "/uploads",
        guardAssetPath(uploads, {
          requireAuth: (req, res, next) => {
            if (req.headers.authorization !== "Bearer test")
              return res.sendStatus(401);
            req.user = { id: 1 };
            return next();
          },
        }),
        createImageOptimization({ uploadsRoot: uploads, cache: create() }),
        express.static(uploads),
      );
      const server = app.listen(0, "127.0.0.1");
      try {
        await new Promise((resolve) => server.once("listening", resolve));
        const base = `http://127.0.0.1:${server.address().port}/uploads`;
        for (const suffix of [
          "/images/photo.%6a%70%67",
          "/images/photo.%6a%70%67?w=100",
          "/tests/avatar_1_fake.jpg?w=100",
        ])
          expect((await fetch(base + suffix)).status).toBe(401);
        expect((await fetch(base + "/escape.jpg?w=100")).status).toBe(400);
        expect(
          (await fetch(base + "/images/avatar_1_real.jpg?w=100")).status,
        ).toBe(200);
        expect((await fetch(base + "/public.txt")).status).toBe(200);
        const raw = await fetch(base + "/images/photo.%6a%70%67", {
          headers: { authorization: "Bearer test" },
        });
        expect(raw.status).toBe(200);
        expect(raw.headers.get("cache-control")).toBe(
          "private, no-store, must-revalidate",
        );
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    },
  );
});
