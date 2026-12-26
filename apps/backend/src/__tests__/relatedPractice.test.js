import { jest } from "@jest/globals";
import { findRelatedPracticeQuestions } from "../modules/questions/relatedPractice.js";

const attempt = "att_01234567-89ab-4def-8123-456789abcdef";
const question = "qst_12345678-89ab-4def-8123-456789abcdef";
const input = {
  questionId: question,
  sourceAttemptId: attempt,
  userId: 42,
  isPro: false,
  count: 20,
  difficulty: "mixed",
  eligibleSql: (param) => `q.is_practice IS TRUE AND (${param}::boolean OR q.is_pro IS NOT TRUE)`,
  practiceSourceLiveLockSql: "q.is_live_locked",
};

describe("strict related practice selection", () => {
  it("uses the authorized completed snapshot topic and excludes the original ID/stem", async () => {
    const db = { query: jest.fn()
      .mockResolvedValueOnce({rows:[{id:10,topic_id:"7",source_text:"Original stem"}]})
      .mockResolvedValueOnce({rows:[{id:11},{id:12}]}) };
    expect(await findRelatedPracticeQuestions(db,input)).toEqual({ids:[11,12],topicId:7});
    expect(db.query).toHaveBeenCalledTimes(2);
    const [seedSql,seedParams]=db.query.mock.calls[0];
    expect(seedSql).toContain("a.user_id = $2");
    expect(seedSql).toContain("LOWER(COALESCE(a.status, '')) IN ('completed', 'submitted')");
    expect(seedSql).toContain("s.metadata->'provenance'->'taxonomy'->>'topic'");
    expect(seedSql).toContain("NOT q.is_live_locked");
    expect(seedSql).toContain("adaptiveSession");
    expect(seedParams).toEqual([attempt,42,question]);
    const [relatedSql,relatedParams]=db.query.mock.calls[1];
    expect(relatedSql).toContain("q.topic_id = $1 AND q.id <> $2");
    expect(relatedSql).toContain("REGEXP_REPLACE");
    expect(relatedSql).toContain("q.is_practice IS TRUE");
    expect(relatedParams).toEqual([7,10,"Original stem",false,null,20]);
  });

  it.each([
    [question.toUpperCase(), attempt.toUpperCase()],
    [question.slice(4), attempt.slice(4)],
  ])("normalizes valid case-insensitive or bare UUIDs", async (questionId, sourceAttemptId) => {
    const db = {query: jest.fn()
      .mockResolvedValueOnce({rows:[{id:10,topic_id:7,source_text:"Seed"}]})
      .mockResolvedValueOnce({rows:[{id:11}]})};
    await expect(findRelatedPracticeQuestions(db,{...input,questionId,sourceAttemptId})).resolves.toEqual({ids:[11],topicId:7});
    expect(db.query.mock.calls[0][1]).toEqual([attempt,42,question]);
  });

  it.each([[attempt,attempt],[question,question],[`qst_${"a".repeat(40000)}`,attempt]])("rejects mismatched prefixes and oversized malformed IDs before querying", async (questionId, sourceAttemptId) => {
    const db = {query: jest.fn()};
    await expect(findRelatedPracticeQuestions(db,{...input,questionId,sourceAttemptId})).rejects.toMatchObject({status:400,code:"INVALID_RELATED_SOURCE"});
    expect(db.query).not.toHaveBeenCalled();
  });

  it("does not query candidates after an inaccessible or uncompleted attempt", async () => {
    const db={query:jest.fn().mockResolvedValue({rows:[]})};
    await expect(findRelatedPracticeQuestions(db,input)).rejects.toMatchObject({status:404,code:"RELATED_SOURCE_UNAVAILABLE"});
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it("restricts direct practice seeds to current eligibility using the caller plan", async()=>{
    const db={query:jest.fn().mockResolvedValueOnce({rows:[{id:10,topic_id:7,source_text:"Seed"}]}).mockResolvedValueOnce({rows:[{id:22}]})};
    expect(await findRelatedPracticeQuestions(db,{...input,sourceAttemptId:null,questionId:10,isPro:true,difficulty:"hard"})).toEqual({ids:[22],topicId:7});
    expect(db.query.mock.calls[0][0]).toContain("q.id = $1 AND q.is_practice IS TRUE");
    expect(db.query.mock.calls[0][1]).toEqual([10,true]);
    expect(db.query.mock.calls[1][1]).toEqual([7,10,"Seed",true,"hard",20]);
  });

  it.each([null,undefined,"", "not-a-topic"])("no topic mapping (%s) cannot become generic practice", async(topic_id)=>{
    const db={query:jest.fn().mockResolvedValue({rows:[{id:10,topic_id,source_text:"Seed"}]})};
    await expect(findRelatedPracticeQuestions(db,input)).rejects.toMatchObject({status:404,code:"NO_RELATED_PRACTICE_QUESTIONS"});
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it("no eligible candidate does not fall back to same subject or random questions",async()=>{
    const db={query:jest.fn().mockResolvedValueOnce({rows:[{id:10,topic_id:7,source_text:"Seed"}]}).mockResolvedValueOnce({rows:[]})};
    await expect(findRelatedPracticeQuestions(db,input)).rejects.toMatchObject({status:404,code:"NO_RELATED_PRACTICE_QUESTIONS"});
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it.each(["", "bad", "2147483648", "10; DELETE FROM questions"])("rejects malformed source without querying (%s)",async(questionId)=>{
    const db={query:jest.fn()};
    await expect(findRelatedPracticeQuestions(db,{...input,questionId})).rejects.toMatchObject({status:400,code:"INVALID_RELATED_SOURCE"});
    expect(db.query).not.toHaveBeenCalled();
  });
});
