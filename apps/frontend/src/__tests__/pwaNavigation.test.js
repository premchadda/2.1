import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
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


describe("versioned PWA installation icons", () => {
  const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const readPublic = (name) => readFileSync(resolve(appRoot, "public", name.replace(/^\//, "")));
  it("preserves app identity, shortcuts, and brand-specific icon paths", () => {
    const manifest = JSON.parse(readPublic("manifest.webmanifest").toString("utf8"));
    expect(manifest).toMatchObject({ id: "/", start_url: "/", scope: "/" });
    expect(manifest.shortcuts.map((shortcut) => shortcut.url)).toEqual(["/test-series", "/live-tests", "/practice", "/current-affairs"]);
    expect(manifest.icons.map((icon) => icon.src)).toEqual([
      "/icons/learner-v2.svg",
      "/icons/learner-v2-192.png",
      "/icons/learner-v2-512.png",
      "/icons/learner-v2-192-maskable.png",
      "/icons/learner-v2-512-maskable.png",
    ]);
    expect(manifest.shortcuts.every((shortcut) => shortcut.icons[0].src === "/icons/learner-v2-192.png")).toBe(true);
    for (const icon of manifest.icons.filter((icon) => icon.type === "image/png")) {
      const bytes = readPublic(icon.src);
      expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      const size = Number(icon.sizes.split("x")[0]);
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
      expect(bytes.equals(readPublic(icon.src.replace("learner-v2-", "icon-")))).toBe(false);
    }
    const touch = readPublic("/icons/learner-v2-apple-touch.png");
    expect(touch.readUInt32BE(16)).toBe(180);
    expect(touch.readUInt32BE(20)).toBe(180);
    expect(touch.equals(readPublic("/icons/apple-touch-icon.png"))).toBe(false);
    const html = readFileSync(resolve(appRoot, "index.html"), "utf8");
    expect(html).toContain('href="/icons/learner-v2.svg"');
    expect(html).toContain('href="/icons/learner-v2-apple-touch.png"');
    expect(html).toContain('content="/icons/learner-v2-192.png"');
  });
});
