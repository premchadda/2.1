import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  adminShellNavigation,
  isAppShellNavigation,
} from "../pwaNavigation.js";

const matches = (path, mode = "navigate", sameOrigin = true) =>
  isAppShellNavigation({
    request: { mode },
    url: new URL(path, "https://example.test"),
    sameOrigin,
  });

describe("admin PWA shell routing", () => {
  it("requests the network shell with matching offline precache fallback", () => {
    expect(adminShellNavigation.handler).toBe("NetworkOnly");
    expect(adminShellNavigation.options).toEqual({
      precacheFallback: { fallbackURL: "/index.html" },
    });
    expect(adminShellNavigation.urlPattern).toBe(isAppShellNavigation);
  });

  it.each([
    "/",
    "/login",
    "/admin",
    "/admin/tests",
    "/admin/stages/1/configuration",
    "/admin/questions",
  ])("handles document navigation to %s", (path) =>
    expect(matches(path)).toBe(true),
  );

  it.each([
    "/assets/AdminDashboard-obsolete.js",
    "/assets/avatar/a.png",
    "/icons/missing.png",
    "/api/admin/tests",
    "/api/auth/login",
    "/socket.io/",
    "/uploads/a.png",
    "/storage/a.pdf",
    "/sw.js",
    "/workbox-old.js",
    "/manifest.webmanifest",
    "/.well-known/security.txt",
  ])("never uses the app shell for %s", (path) =>
    expect(matches(path)).toBe(false),
  );

  it("does not match cross-origin or fetch/subresource requests", () => {
    expect(matches("/admin", "cors")).toBe(false);
    expect(matches("/admin", "navigate", false)).toBe(false);
  });
});


describe("versioned PWA installation icons", () => {
  const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const readPublic = (name) => readFileSync(resolve(appRoot, "public", name.replace(/^\//, "")));
  it("preserves app identity, shortcuts, and brand-specific icon paths", () => {
    const manifest = JSON.parse(readPublic("manifest.webmanifest").toString("utf8"));
    expect(manifest).toMatchObject({ id: "/admin", start_url: "/", scope: "/" });
    expect(manifest.shortcuts.map((shortcut) => shortcut.url)).toEqual(["/admin/logs", "/admin/system-health"]);
    expect(manifest.icons.map((icon) => icon.src)).toEqual([
      "/icons/admin-v2.svg",
      "/icons/admin-v2-192.png",
      "/icons/admin-v2-512.png",
      "/icons/admin-v2-192-maskable.png",
      "/icons/admin-v2-512-maskable.png",
    ]);
    expect(manifest.shortcuts.every((shortcut) => shortcut.icons[0].src === "/icons/admin-v2-192.png")).toBe(true);
    for (const icon of manifest.icons.filter((icon) => icon.type === "image/png")) {
      const bytes = readPublic(icon.src);
      expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      const size = Number(icon.sizes.split("x")[0]);
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
      expect(bytes.equals(readPublic(icon.src.replace("admin-v2-", "icon-")))).toBe(false);
    }
    const touch = readPublic("/icons/admin-v2-apple-touch.png");
    expect(touch.readUInt32BE(16)).toBe(180);
    expect(touch.readUInt32BE(20)).toBe(180);
    expect(touch.equals(readPublic("/icons/apple-touch-icon.png"))).toBe(false);
    const html = readFileSync(resolve(appRoot, "index.html"), "utf8");
    expect(html).toContain('href="/icons/admin-v2.svg"');
    expect(html).toContain('href="/icons/admin-v2-apple-touch.png"');
    expect(html).toContain('content="/icons/admin-v2-192.png"');
  });
});
