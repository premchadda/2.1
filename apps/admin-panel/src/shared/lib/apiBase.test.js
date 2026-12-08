import { describe, expect, it } from "vitest";
import { HOSTED_API_UPSTREAM, resolveAdminApiOrigin } from "./apiBase.js";

describe("admin API origin", () => {
  it("selects first-party Vercel rewrites for the configured hosted upstream", () => {
    expect(resolveAdminApiOrigin(HOSTED_API_UPSTREAM, true)).toBe("");
    expect(resolveAdminApiOrigin(`${HOSTED_API_UPSTREAM}/api/`, true)).toBe("");
  });

  it("preserves independently configured dev and custom origins", () => {
    expect(resolveAdminApiOrigin(`${HOSTED_API_UPSTREAM}/api/`, false)).toBe(
      HOSTED_API_UPSTREAM,
    );
    expect(resolveAdminApiOrigin("https://example.test/api/", true)).toBe(
      "https://example.test",
    );
  });
});
