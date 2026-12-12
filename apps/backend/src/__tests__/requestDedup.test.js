import { EventEmitter } from "node:events";
import { jest } from "@jest/globals";
import cacheControl from "../middleware/cacheControl.js";
import requestDedup from "../middleware/requestDedup.js";

const PUBLIC_PATH = "/api/settings/public";

function runGet(path, headers = {}) {
  const req = { method: "GET", originalUrl: path, path, headers };
  const responseHeaders = new Map();
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    getHeader: (key) => responseHeaders.get(key.toLowerCase()),
    setHeader: (key, value) => responseHeaders.set(key.toLowerCase(), value),
    set(key, value) {
      this.setHeader(key, value);
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json: jest.fn(),
  });
  const next = jest.fn();
  cacheControl(req, res, () => requestDedup(req, res, next));
  return { res, next };
}

describe("request deduplication boundaries", () => {
  test.each([
    ["/api/auth/me", {}],
    ["/api/admin/fixture", {}],
    ["/api/tests/1/attempts", {}],
    ["/api/pyps/categories", {}],
    [PUBLIC_PATH, { cookie: "placeholder=fixture" }],
    [PUBLIC_PATH, { authorization: "Bearer fixture" }],
  ])("does not coalesce ineligible requests: %s %j", (path, headers) => {
    const first = runGet(path, headers);
    const second = runGet(path, headers);
    expect(first.next).toHaveBeenCalledTimes(1);
    expect(second.next).toHaveBeenCalledTimes(1);
    expect(second.res.getHeader("cache-control")).toMatch(/no-store.*private/);
    first.res.emit("finish");
    second.res.emit("finish");
  });

  test("coalesces anonymous public reads and retains the route cache policy", () => {
    const first = runGet(PUBLIC_PATH);
    const second = runGet(PUBLIC_PATH);
    expect(first.next).toHaveBeenCalledTimes(1);
    expect(second.next).not.toHaveBeenCalled();
    const payload = { success: true, data: { fixture: true } };
    first.res.set("Cache-Control", "no-store").set("X-Settings-Fallback", "1");
    first.res.json(payload);
    expect(second.res.json).toHaveBeenCalledWith(payload);
    expect(second.res.getHeader("cache-control")).toBe("no-store");
    expect(second.res.getHeader("x-settings-fallback")).toBe("1");
    expect(second.res.getHeader("vary")).toBe(
      "Accept-Encoding, Cookie, Authorization, Origin",
    );
  });

  test("a shared error avoids caching and preserves the response status", () => {
    const first = runGet(PUBLIC_PATH);
    const second = runGet(PUBLIC_PATH);
    first.res.status(503).json({ success: false });
    expect(first.res.getHeader("cache-control")).toBe("no-store");
    expect(second.res.getHeader("cache-control")).toBe("no-store");
    expect(second.res.statusCode).toBe(503);
  });

  test("a dropped leader releases waiting clients immediately", () => {
    const first = runGet(PUBLIC_PATH);
    const second = runGet(PUBLIC_PATH);
    first.res.emit("close");
    expect(second.res.statusCode).toBe(503);
    expect(second.res.getHeader("cache-control")).toBe("no-store");
    expect(second.res.json).toHaveBeenCalledTimes(1);
    const retry = runGet(PUBLIC_PATH);
    expect(retry.next).toHaveBeenCalledTimes(1);
    retry.res.emit("finish");
  });
});
