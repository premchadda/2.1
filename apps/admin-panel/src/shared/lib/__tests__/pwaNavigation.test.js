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
