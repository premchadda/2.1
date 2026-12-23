import { createHash } from "node:crypto";
import {
  jest,
  describe,
  test,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
import {
  guardTestContentStatic,
  readTestContentByPath,
  saveVersionedTestContent,
  warmTestContent,
} from "../services/import/testContentStorage.js";

const initialEnv = { ...process.env };
const originalFetch = global.fetch;
const objects = new Map();
let fetchMock;

function pathFor(data) {
  const raw = JSON.stringify(data);
  const digest = createHash("sha256").update(raw).digest("hex");
  return {
    path: `private-test-content/${data.testId}/${digest}.json`,
    key: `test-content/versions/${data.testId}/${digest}.json`,
    raw,
  };
}

const sample = (testId, text = "Question one") => ({
  testId,
  sections: [
    { name: "English", questions: [{ questionText: text, correctOption: 0 }] },
  ],
});

beforeEach(() => {
  Object.assign(process.env, {
    TEST_CONTENT_PROVIDER: "supabase",
    SUPABASE_URL: "https://storage.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-service-key",
  });
  objects.clear();
  fetchMock = jest.fn(async (url, opts) => {
    const href = String(url);
    const key = href
      .split("/storage/v1/object/")[1]
      .replace(/^authenticated\//, "");
    if (opts.method === "POST") {
      objects.set(key, opts.body);
      return new Response("{}", { status: 200 });
    }
    if (!objects.has(key)) return new Response("{}", { status: 404 });
    const raw = objects.get(key);
    const etag = `"${createHash("sha256").update(raw).digest("hex")}"`;
    if (opts.headers["If-None-Match"] === etag) {
      return new Response(null, { status: 304 });
    }
    return new Response(raw, { status: 200, headers: { etag } });
  });
  global.fetch = fetchMock;
});

afterEach(() => {
  global.fetch = originalFetch;
  for (const key of [
    "TEST_CONTENT_PROVIDER",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]) {
    if (initialEnv[key] === undefined) delete process.env[key];
    else process.env[key] = initialEnv[key];
  }
});

describe("immutable file-content identity and bounded preparation", () => {
  test("different content never overwrites the published path; cache serves independent copies", async () => {
    const oldData = sample(50101);
    const nextData = sample(50101, "Edited version");
    const oldPath = await saveVersionedTestContent(50101, oldData);
    const nextPath = await saveVersionedTestContent(50101, nextData);
    expect(oldPath).toBe(pathFor(oldData).path);
    expect(nextPath).not.toBe(oldPath);
    expect(objects.size).toBe(2);
    const [a, b] = await Promise.all([
      readTestContentByPath(oldPath, 50101),
      readTestContentByPath(oldPath, 50101),
    ]);
    a.sections[0].questions[0].correctOption = 3;
    expect(b).toEqual(oldData);
    expect(await readTestContentByPath(oldPath, 50101)).toEqual(oldData);
    expect(await readTestContentByPath(nextPath, 50101)).toEqual(nextData);
    expect(
      fetchMock.mock.calls.filter(([, opts]) => opts.method === "GET"),
    ).toHaveLength(2);
    await expect(readTestContentByPath(oldPath, 50102)).rejects.toThrow(
      "identity mismatch",
    );
  });

  test("rejects corrupted storage bytes and never caches them", async () => {
    const data = sample(50102);
    const { key, path, raw } = pathFor(data);
    objects.set(key, JSON.stringify(sample(50102, "Corrupted")));
    await expect(readTestContentByPath(path, 50102)).rejects.toThrow(
      "checksum mismatch",
    );
    objects.set(key, raw);
    expect(await readTestContentByPath(path, 50102)).toEqual(data);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("never falls back to mutable legacy bytes for an absent version", async () => {
    const { path } = pathFor(sample(50103));
    objects.set("test-content/50103.json", JSON.stringify(sample(50103)));
    await expect(readTestContentByPath(path, 50103)).rejects.toThrow("404");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("eligible warm request shares the verified read; wrong test and legacy path do not fetch", async () => {
    const data = sample(50104);
    const { path, key, raw } = pathFor(data);
    objects.set(key, raw);
    warmTestContent("storage/tests/50104.json", 9999);
    warmTestContent(path, 9999);
    expect(fetchMock).not.toHaveBeenCalled();
    warmTestContent(path, 50104);
    expect(await readTestContentByPath(path, 50104)).toEqual(data);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("legacy file always revalidates, returns changed data immediately, and never trusts cache on a network error", async () => {
    const id = 50107;
    const path = `storage/tests/${id}.json`;
    const key = `test-content/${id}.json`;
    objects.set(key, JSON.stringify(sample(id)));
    const first = await readTestContentByPath(path, id);
    expect(first).toEqual(sample(id));
    expect(await readTestContentByPath(path, id)).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers["If-None-Match"]).toMatch(/^"/);
    objects.set(key, JSON.stringify(sample(id, "New question")));
    expect(await readTestContentByPath(path, id)).toEqual(
      sample(id, "New question"),
    );
    fetchMock.mockRejectedValueOnce(new Error("connection failed"));
    await expect(readTestContentByPath(path, id)).rejects.toThrow(
      "connection failed",
    );
  });

  test("rejects a mismatched payload even if digest matches its bytes", async () => {
    const data = sample(50105);
    const { path, key, raw } = pathFor(data);
    objects.set(key.replace("50105", "50106"), raw);
    await expect(
      readTestContentByPath(path.replace("50105", "50106"), 50106),
    ).rejects.toThrow("identity or sections");
  });
});

describe("private answer files are never static assets", () => {
  test.each([
    "/tests/7.json",
    "/%74ests/7.json",
    "//tests/versions/7/abc.json",
    "/public/../tests/7.json",
    "/public%2f..%2ftests%2f7.json",
    "/tests%5c7.json",
  ])("blocks direct and encoded key path %s", (requestPath) => {
    const res = {
      status: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      end: jest.fn(),
    };
    const next = jest.fn();
    guardTestContentStatic({ path: requestPath }, res, next);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
  });
  test("retains access pipeline for other assets", () => {
    const next = jest.fn();
    guardTestContentStatic({ path: "/study/diagram.png" }, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
