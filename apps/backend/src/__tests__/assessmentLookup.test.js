import { jest } from "@jest/globals";
import {
  answersNormalizeLocally,
  canonicalAssessmentLookup,
  canonicalStartLookup,
  readCanonicalStartTest,
  readAssessmentPair,
  readPhysicalResumeSummary,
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

  it("allowlists canonical start lookup and leaves numeric-like aliases to the fallback", async()=>{
    expect(canonicalStartLookup("982")).toEqual({test:982,testColumn:"id"});
    expect(canonicalStartLookup(testId)).toEqual({test:testId,testColumn:"public_id"});
    for(const id of ["001","982x","982; DROP TABLE tests","2147483648","series-slug"]) expect(canonicalStartLookup(id)).toBeNull();
    const client={query:jest.fn(async()=>({rows:[{id:982}]}))};
    expect(await readCanonicalStartTest(client,canonicalStartLookup("982"))).toEqual({id:982});
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining("t.id = $1"),[982]);
    await readCanonicalStartTest(client,canonicalStartLookup(testId));
    expect(client.query).toHaveBeenLastCalledWith(expect.stringContaining("t.public_id = $1"),[testId]);
    expect(await readCanonicalStartTest(client,{testColumn:"id;drop",test:1})).toBeNull();
    expect(client.query).toHaveBeenCalledTimes(2);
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

  it("includes telemetry counts only for submit pair lookup", async () => {
    const row={anti_cheat:{tabSwitches:8,windowBlurs:4}};
    const client={query:jest.fn(async()=>({rows:[row]}))};
    const key=canonicalAssessmentLookup("982",attemptId);
    expect(await readAssessmentPair(client,key,{user:{id:2},includeAntiCheat:true})).toEqual(row);
    const [sql,params]=client.query.mock.lastCall;
    expect(sql).toContain("FROM attempt_events WHERE attempt_id = a.id");
    expect(sql).toContain("'tab_switch', 'visibility_hidden'");
    expect(params).toEqual([982,attemptId,2,false]);
    await readAssessmentPair(client,key,{user:{id:2}});
    expect(client.query.mock.lastCall[0]).not.toContain("attempt_events");
  });

  it("returns only physical snapshot validation and stripped timing revision, scoped to owner/test", async()=>{
    const revision="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const row={question_count:200,requires_full_read:false,revision:{id:revision,snapshot:{test:{}}}};
    const client={query:jest.fn(async()=>({rows:[row]}))};
    expect(await readPhysicalResumeSummary(client,3,2,982,revision)).toEqual(row);
    const [sql,params]=client.query.mock.lastCall;
    expect(sql).toContain("a.id = $1 AND a.user_id = $2 AND a.test_id = $3");
    expect(sql).toContain("r.snapshot - 'placements'");
    expect(sql).toContain("aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb");
    expect(sql).toContain("to_jsonb(aqs)->>'content_ordinal' IS NOT NULL");
    expect(sql).toContain("to_jsonb(a)->>'artifact_hash' IS NULL");
    expect(params).toEqual([3,2,982,revision]);
  });

  it("does not allow alias normalization to acquire another DB connection under the lock", () => {
    expect(
      answersNormalizeLocally([{ questionId: 1 }, { questionId: "2" }, null]),
    ).toBe(true);
    expect(answersNormalizeLocally([{ questionId: "qst_123" }])).toBe(false);
    expect(answersNormalizeLocally([{ questionId: "01" }])).toBe(false);
  });
});
