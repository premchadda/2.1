import { beforeEach, describe, expect, it } from "vitest";
import {
  PWA_UPDATED_AT_KEY,
  consumeJustUpdated,
  isActiveTestPath,
  isAuthUpdatePath,
  markUpdateApplied,
} from "../shared/lib/pwaUpdate";

describe("isActiveTestPath", () => {
  beforeEach(() => sessionStorage.clear());

  it.each([
    "/ssc-cgl/tests/123",
    "/ssc-cgl/tests/123/instructions",
    "/ssc-cgl/tests/123/result",
    "/test/12/34",
    "/test-result/12/34",
    "/test-review/12/34",
    "/live-tests/5",
    "/live-test-results/5",
    "/live-tests/5/review",
    "/live-tests/5/leaderboard",
    "/pyp/3/test",
    "/catalog-quiz/9",
    "/quizzes/tests/9/instructions",
    "/practice",
    "/practice/chapter/abc",
  ])("blocks an update reload on %s", (path) => {
    expect(isActiveTestPath(path)).toBe(true);
  });

  it.each([
    "/",
    "/dashboard",
    "/test-series",
    "/live-tests",
    "/exam/1",
    "/blog/2",
  ])("allows an update reload on %s", (path) => {
    expect(isActiveTestPath(path)).toBe(false);
  });

  it("honours the sessionStorage guard set by the test interface", () => {
    sessionStorage.setItem("trstprep_active_test", "true");
    expect(isActiveTestPath("/dashboard")).toBe(true);
  });
});

describe("isAuthUpdatePath", () => {
  it.each(["/login", "/signup", "/verify-email", "/forgot-password", "/RESET-PASSWORD/"])(
    "defers updates on %s", (path) => expect(isAuthUpdatePath(path)).toBe(true),
  );
  it("allows an ordinary page", () => expect(isAuthUpdatePath("/dashboard")).toBe(false));
});

describe("update marker", () => {
  beforeEach(() => sessionStorage.clear());

  it("round-trips a fresh marker exactly once", () => {
    markUpdateApplied();
    expect(sessionStorage.getItem(PWA_UPDATED_AT_KEY)).toBeTruthy();
    expect(consumeJustUpdated()).toBe(true);
    // Read-and-clear: the celebration must not repeat on the next mount.
    expect(consumeJustUpdated()).toBe(false);
  });

  it("ignores and clears a stale marker", () => {
    sessionStorage.setItem(
      PWA_UPDATED_AT_KEY,
      String(Date.now() - 10 * 60 * 1000),
    );
    expect(consumeJustUpdated()).toBe(false);
    expect(sessionStorage.getItem(PWA_UPDATED_AT_KEY)).toBeNull();
  });
});
