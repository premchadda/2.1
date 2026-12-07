import { afterEach, describe, expect, it, vi } from "vitest";

describe("learner API origin", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    [true, "https://trstprep-v-1.onrender.com/api/", "/api"],
    [true, "/api", "/api"],
    [true, "https://api.example.com/api/", "https://api.example.com/api"],
    [false, "http://localhost:5001/api", "http://localhost:5001/api"],
  ])(
    "resolves production=%s with API URL %s",
    async (prod, configured, expected) => {
      vi.stubEnv("PROD", prod);
      vi.stubEnv("VITE_API_URL", configured);

      const { API_URL } = await import("../shared/lib/apiBase.js");
      expect(API_URL).toBe(expected);
    },
  );
});
