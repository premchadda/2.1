import { describe, expect, it } from "vitest";
import {
  historicalResultHref,
  historyAttemptId,
  readResultAttempt,
} from "../shared/utils/resultNavigation.js";

const testId = "tst_12345678-1234-4321-1234-123456789012";
const oldAttemptId = "att_12345678-1234-4321-1234-123456789111";
const newAttemptId = "att_12345678-1234-4321-1234-123456789222";
const base = {
  testId,
  testSlug: "paper-slug",
  seriesSlug: "ssc-cgl",
  score: 42,
  accuracy: 80,
  type: "mock",
};
describe("result navigation identity", () => {
  it("distinguishes two attempts of the same test using the actual API DTO", () => {
    const old = historicalResultHref({ ...base, id: oldAttemptId });
    const next = historicalResultHref({ ...base, id: newAttemptId });
    expect(old).toBe(
      `/test-result/ssc-cgl/${testId}?attemptId=${oldAttemptId}`,
    );
    expect(next).toBe(
      `/test-result/ssc-cgl/${testId}?attemptId=${newAttemptId}`,
    );
    expect(old).not.toBe(next);
    expect(readResultAttempt(old.slice(old.indexOf("?")))).toEqual({
      attemptId: oldAttemptId,
      invalid: false,
    });
  });

  it("keeps creator quiz templates out of attempt results", () => {
    const row = {
      id: 9,
      testId: 9,
      testSlug: "quiz-nine",
      type: "quiz",
      score: null,
      accuracy: null,
      seriesId: null,
    };
    expect(historyAttemptId(row)).toBeNull();
    expect(historicalResultHref(row)).toBe("/catalog-quiz/quiz-nine");
  });

  it("keeps legacy latest-result routes when no attempt identity is present", () => {
    expect(historicalResultHref(base)).toBe("/test-result/ssc-cgl/paper-slug");
    expect(readResultAttempt("")).toEqual({ attemptId: null, invalid: false });
    expect(readResultAttempt("", { attemptId: 14 })).toEqual({
      attemptId: "14",
      invalid: false,
    });
  });

  it("never interprets invalid or repeated explicit attempt IDs as latest", () => {
    for (const search of [
      "?attemptId=",
      "?attemptId=../other",
      "?attemptId=a&attemptId=b",
    ]) {
      expect(readResultAttempt(search, { attemptId: "old" })).toEqual({
        attemptId: null,
        invalid: true,
      });
    }
  });
});
