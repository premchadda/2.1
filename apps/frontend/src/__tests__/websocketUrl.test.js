import { describe, it, expect, afterEach, vi } from "vitest";
import {
  normalizeSocketUrl,
  resolveSocketUrl,
} from "../shared/lib/websocket.js";
import { normalizeSocketUrl as sharedNormalizeSocketUrl } from "@trstprep/shared-hooks/useWebSocket";

describe("Socket URL normalization (FE-06)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("strips trailing /api and slashes so Socket.IO uses the root namespace", () => {
    expect(normalizeSocketUrl("https://api.example.com/api")).toBe(
      "https://api.example.com",
    );
    expect(normalizeSocketUrl("https://api.example.com/api/")).toBe(
      "https://api.example.com",
    );
    expect(normalizeSocketUrl("https://api.example.com/v1/api")).toBe(
      "https://api.example.com",
    );
    expect(normalizeSocketUrl("https://api.example.com/api/v1/")).toBe(
      "https://api.example.com",
    );
    expect(normalizeSocketUrl("https://api.example.com///")).toBe(
      "https://api.example.com",
    );
    expect(sharedNormalizeSocketUrl("https://api.example.com/api/")).toBe(
      "https://api.example.com",
    );
    expect(sharedNormalizeSocketUrl("https://api.example.com/v1/api")).toBe(
      "https://api.example.com",
    );
  });

  it("resolveSocketUrl strips /api from VITE_API_URL", () => {
    vi.stubEnv("VITE_SOCKET_URL", "");
    vi.stubEnv("VITE_BACKEND_URL", "");
    vi.stubEnv("VITE_API_URL", "https://api.trstprep.example/api");
    expect(resolveSocketUrl()).toBe("https://api.trstprep.example");
  });
});
