import { jest } from "@jest/globals";
import {
  answersNormalizeLocally,
  canonicalAssessmentLookup,
  readAssessmentPair,
} from "../modules/tests/assessmentLookup.js";

const attemptId = "att_01234567-89ab-4def-8123-456789abcdef";
const testId = "tst_12345678-89ab-4def-8123-456789abcdef";

describe("exact assessment pair query", () => {
  it("uses only canonical server identifiers and leaves legacy aliases alone", () => {
    expect(canonicalAssessmentLookup("982", attemptId)).toEqual({
      test: 982,
      attempt: attemptId,
      testColumn: "id",
    });
    expect(canonicalAssessmentLookup(testId, attemptId)).toEqual({
      test: testId,
      attempt: attemptId,
      testColumn: "public_id",
    });
    for (const value of [
      "1; DROP TABLE tests",
      "test-series-slug",
      "2147483648",
      "01",
      "123abc",
    ]) {
      expect(canonicalAssessmentLookup(value, attemptId)).toBeNull();
    }
    expect(canonicalAssessmentLookup("982", 10)).toBeNull();
    expect(canonicalAssessmentLookup("982", "att_invalid")).toBeNull();
  });

  it("joins one exact pair, locks only attempt, and strips placements from the revision", async () => {
    const row = {
      attempt: { id: 3, user_id: 2 },
      test: { id: 982 },
      revision: null,
    };
    const client = { query: jest.fn(async () => ({ rows: [row] })) };
    const key = canonicalAssessmentLookup("982", attemptId);
    expect(
      await readAssessmentPair(client, key, { lock: true, user: { id: 2 } }),
    ).toEqual(row);
    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, args] = client.query.mock.calls[0];
    expect(sql).toContain("JOIN tests t ON t.id = a.test_id");
    expect(sql).toContain("t.id = $1 AND a.public_id = $2");
    expect(sql).toContain("FOR UPDATE OF a");
    expect(sql).toContain("r.snapshot - 'placements'");
    expect(sql).toContain("a.user_id = $3 OR $4::boolean");
    expect(args).toEqual([982, attemptId, 2, false]);
    await readAssessmentPair(
      client,
      canonicalAssessmentLookup(testId, attemptId),
      { user: { id: 1, role: "admin" } },
    );
    expect(client.query.mock.calls[1][0]).toContain("t.public_id = $1");
    expect(client.query.mock.calls[1][0]).not.toContain("FOR UPDATE");
  });

  it("does not allow alias normalization to acquire another DB connection under the lock", () => {
    expect(
      answersNormalizeLocally([{ questionId: 1 }, { questionId: "2" }, null]),
    ).toBe(true);
    expect(answersNormalizeLocally([{ questionId: "qst_123" }])).toBe(false);
    expect(answersNormalizeLocally([{ questionId: "01" }])).toBe(false);
  });
});
