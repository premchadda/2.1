import { describe, test, expect, beforeEach, afterEach } from "@jest/globals";
import { getRefreshSecret } from "../modules/auth/refreshSecret.js";

// Regression coverage for issue #85: the refresh-token secret must be an
// independent secret, never derived from JWT_SECRET.
describe("refresh token secret resolution", () => {
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalRefreshSecret = process.env.JWT_REFRESH_SECRET;

  beforeEach(() => {
    // A valid access-token secret is always present: the point is that it is
    // never used as the refresh secret or as input to derive one.
    process.env.JWT_SECRET = "AccessTokenSecret-With-Mixed-Case-123!";
  });

  afterEach(() => {
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
    if (originalRefreshSecret === undefined)
      delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = originalRefreshSecret;
  });

  test("returns the explicitly configured JWT_REFRESH_SECRET", () => {
    process.env.JWT_REFRESH_SECRET = "configured-refresh-secret";
    expect(getRefreshSecret()).toBe("configured-refresh-secret");
  });

  test("fails fast when JWT_REFRESH_SECRET is unset, even with JWT_SECRET set", () => {
    delete process.env.JWT_REFRESH_SECRET;
    expect(() => getRefreshSecret()).toThrow(/JWT_REFRESH_SECRET/);
  });

  test("never falls back to JWT_SECRET", () => {
    delete process.env.JWT_REFRESH_SECRET;
    let resolved;
    try {
      resolved = getRefreshSecret();
    } catch {
      resolved = undefined;
    }
    expect(resolved).toBeUndefined();
    expect(resolved).not.toBe(process.env.JWT_SECRET);
  });
});
