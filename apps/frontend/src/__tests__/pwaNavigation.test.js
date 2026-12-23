import { describe, expect, it, beforeEach } from "vitest";
import { isAppShellNavigation } from "../shared/lib/pwaNavigation.js";
import { canAutoReloadChunk } from "../shared/utils/lazyWithRetry.js";
import config from "../../vercel.json";

const route = config.rewrites.find((row) => row.destination === "/index.html");
const pattern = new RegExp(`^${route.source}$`);
const match = (pathname, mode = "navigate", sameOrigin = true) =>
  isAppShellNavigation({
    request: { mode },
    url: new URL(pathname, "https://example.test"),
    sameOrigin,
  });

describe("app shell fallback", () => {
  it.each([
    "/",
    "/dashboard",
    "/test-result/abc/tst_123",
    "/practice/subject/english",
    "/exam/ssc-cgl/year/2026",
  ])("uses fresh document navigation on %s", (path) => {
    expect(pattern.test(path)).toBe(true);
    expect(match(path)).toBe(true);
  });
  it.each([
    "/assets/Dashboard-old.js",
    "/assets/avatar/x.png",
    "/icons/missing.png",
    "/api/tests",
    "/socket.io/",
    "/uploads/a.png",
    "/storage/a.png",
    "/sw.js",
    "/workbox-old.js",
    "/.well-known/security.txt",
    "/manifest.webmanifest",
    "/robots.txt",
  ])("never returns a cached or rewritten HTML shell to %s", (path) => {
    expect(pattern.test(path)).toBe(false);
    expect(match(path)).toBe(false);
  });
  it("does not intercept scripts/fetches or cross-origin navigations", () => {
    expect(match("/dashboard", "cors")).toBe(false);
    expect(match("/dashboard", "navigate", false)).toBe(false);
    expect(
      config.headers.find((x) => x.source === "/assets/:file").headers,
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "Cache-Control",
          value: expect.stringContaining("immutable"),
        }),
      ]),
    );
  });
});

describe("automatic chunk error recovery safety", () => {
  beforeEach(() => sessionStorage.clear());
  it.each([
    "/practice",
    "/catalog-quiz/1",
    "/quizzes/tests/1/instructions",
    "/test-result/series/1",
    "/login",
  ])("never auto-reloads %s", (path) =>
    expect(canAutoReloadChunk(path)).toBe(false),
  );
  it("never auto-reloads with a persisted active test guard", () => {
    sessionStorage.setItem("trstprep_active_test", "true");
    expect(canAutoReloadChunk("/dashboard")).toBe(false);
  });
  it("never auto-reloads while a form is being edited", () => {
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    try {
      expect(canAutoReloadChunk("/dashboard")).toBe(false);
    } finally {
      field.remove();
    }
  });
});
