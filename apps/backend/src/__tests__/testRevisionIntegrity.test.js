import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import express from "express";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const mockFindTest = jest.fn();
const mockEnsureInitialRevision = jest.fn();
const mockGetTestRevisionById = jest.fn();
const mockPrepareInitialTestRevision = jest.fn();
const mockFindEntityByIdentifier = jest.fn();
const mockPublishEvent = jest.fn();
const mockReadTestContent = jest.fn();

const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();
const mockPoolQuery = jest.fn();
const mockDbFind = jest.fn();
const mockDbInsertOne = jest.fn();
const mockDbUpdateById = jest.fn();
const mockCheckAttemptLimitFromCount = jest.fn(() => ({ hasReached: false }));

const mockClient = { query: async (...args) => {
  const result = await mockClientQuery(...args);
  if (String(args[0]).includes("AS completed") && !result.rows?.length) {
    return { rows: [{ total: 0, completed: 0 }] };
  }
  return result;
}, release: mockClientRelease };
const mockPool = {
  query: mockPoolQuery,
  connect: jest.fn(async () => mockClient),
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: mockPool,
    dbHelpers: {
      pool: mockPool,
      find: (...args) => mockDbFind(...args),
      insertOne: (...args) => mockDbInsertOne(...args),
      updateById: (...args) => mockDbUpdateById(...args),
      toCamel: (row) => row,
    },
  }),
);

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  applyIdentityGucs: jest.fn(async () => {}),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = req.user || { id: 42, role: "student" };
    next();
  },
  optionalAuth: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(async () => {}),
}));

jest.unstable_mockModule("../shared/utils/attempt-limits.js", () => ({
  checkAttemptLimitFromCount: mockCheckAttemptLimitFromCount,
}));

jest.unstable_mockModule("../infrastructure/queue/queueManager.js", () => ({
  isQueueEnabled: jest.fn(() => true),
}));

jest.unstable_mockModule("../services/core/index.js", () => ({
  analyticsService: {},
  leaderboardService: {},
  notificationService: {},
  recommendationService: {},
  rankPredictionService: {
    calculateCohortPercentile: jest.fn(() => null),
  },
}));

jest.unstable_mockModule("../shared/utils/public-id-response.js", () => ({
  getPublicResponseId: (_db, _collection, _row, fallback) => fallback,
}));

jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: {
    getTestEntitlement: jest.fn(() => ({ canAttempt: true })),
  },
}));

jest.unstable_mockModule("../shared/utils/test-utils.js", () => ({
  findTestByIdentifier: (...args) => mockFindTest(...args),
}));

const mockControllerRouter = express.Router();
const mockCatalogQuizRouter = express.Router();

jest.unstable_mockModule("../modules/tests/test.controller.js", () => ({
  default: mockControllerRouter,
}));

jest.unstable_mockModule("../modules/tests/catalogQuiz.routes.js", () => ({
  default: mockCatalogQuizRouter,
  toPublicQuizDTO: (quiz) => quiz,
}));

jest.unstable_mockModule("../modules/tests/testRevisions.service.js", () => ({
  ensureInitialRevision: (...args) => mockEnsureInitialRevision(...args),
  getTestRevisionById: (...args) => mockGetTestRevisionById(...args),
  prepareInitialTestRevision: (...args) =>
    mockPrepareInitialTestRevision(...args),
}));

jest.unstable_mockModule("../services/core/sessionHandoffService.js", () => ({
  isSourceSessionEvicted: jest.fn(() => false),
}));

jest.unstable_mockModule("../infrastructure/events/eventBus.js", () => ({
  emitDomainEvent: (...args) => mockPublishEvent(...args),
}));

jest.unstable_mockModule("../shared/utils/identifier-utils.js", () => ({
  findEntityByIdentifier: (...args) => mockFindEntityByIdentifier(...args),
  getInternalId: (entity) => entity?._id ?? entity?.id ?? null,
}));

jest.unstable_mockModule("../services/import/testContentStorage.js", () => ({
  readTestContentByPath: (...args) => mockReadTestContent(...args),
}));

const { default: testRouter } = await import("../modules/tests/test.routes.js");

const invokeFinalHandler = async (router, method, path, reqOverrides = {}) => {
  const layer = router.stack.find(
    (entry) =>
      entry.route &&
      entry.route.path === path &&
      entry.route.methods?.[method.toLowerCase()],
  );
  if (!layer) throw new Error(`Route ${method} ${path} not found`);
  const handlers = layer.route.stack.map((s) => s.handle);
  const handler = handlers[handlers.length - 1];

  const req = {
    method: method.toUpperCase(),
    path,
    query: {},
    params: {},
    body: {},
    headers: {},
    user: { id: 42, role: "student" },
    ...reqOverrides,
  };
  let statusCode = 200;
  let body = null;
  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      body = payload;
      return res;
    },
    setHeader: jest.fn(),
    set: jest.fn(),
    headersSent: false,
  };

  await handler(req, res, (err) => {
    if (err) throw err;
  });

  return { statusCode, body };
};

describe("instruction-only revision preparation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDbFind.mockResolvedValue([]);
    mockPoolQuery.mockResolvedValue({ rows: [{ id: null, completed_count: 0 }] });
    mockPrepareInitialTestRevision.mockResolvedValue({ prepared: true });
  });
  it("returns only readiness and creates no learner attempt", async () => {
    mockFindTest.mockResolvedValueOnce({
      id: 10,
      status: "published",
      is_active: true,
      type: "free",
      duration: 60,
      content_source: "database",
    });
    const result = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/prepare",
      { params: { testId: "10" }, body: {} },
    );
    expect(result).toEqual({
      statusCode: 200,
      body: { success: true, prepared: true },
    });
    expect(mockPrepareInitialTestRevision).toHaveBeenCalledWith(
      mockPool,
      10,
      42,
    );
    expect(mockDbInsertOne).not.toHaveBeenCalled();
    expect(mockDbUpdateById).not.toHaveBeenCalled();
  });
  it("does not prepare drafts or live tests", async () => {
    mockFindTest.mockResolvedValueOnce({
      id: 10,
      status: "draft",
      is_active: true,
      type: "free",
    });
    const draft = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/prepare",
      { params: { testId: "10" } },
    );
    expect(draft.statusCode).toBe(404);
    mockFindTest.mockResolvedValueOnce({
      id: 10,
      status: "published",
      is_live: true,
      type: "live",
    });
    const live = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/prepare",
      { params: { testId: "10" } },
    );
    expect(live.body).toEqual({ success: true, prepared: false });
    expect(mockPrepareInitialTestRevision).not.toHaveBeenCalled();
  });
});

const REV_ID = "11111111-1111-4111-8111-111111111111";
const OPT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OPT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("Standard test revision integrity & option identity (BE-01, BE-02, BE-07)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockClientQuery.mockResolvedValue({ rows: [] });
    mockPoolQuery.mockResolvedValue({ rows: [] });
    mockDbFind.mockResolvedValue([]);
  });

  it("uses one canonical start transaction and exact count after the advisory lock", async()=>{
    const test = {id:10,status:"published",isActive:true,duration:60};
    mockClientQuery.mockImplementation(async sql=>({
      rows: String(sql).includes("SELECT t.* FROM tests t") ? [test]
        : String(sql).includes("_start_total") ? [{id:null,_start_total:1003,_start_completed:3}]
        : [],
    }));
    mockCheckAttemptLimitFromCount.mockReturnValueOnce({hasReached:true,message:"Limit reached"});
    const result=await invokeFinalHandler(testRouter,"POST","/:testId/start",{params:{testId:"10"},body:{}});
    expect(result).toMatchObject({statusCode:403,body:{code:"ATTEMPT_LIMIT_REACHED"}});
    const sqls=mockClientQuery.mock.calls.map(([sql])=>String(sql));
    expect(sqls[0]).toBe("BEGIN");
    expect(sqls[1]).toContain("SELECT t.* FROM tests t");
    expect(sqls[2]).toContain("pg_advisory_xact_lock");
    expect(sqls[3]).toContain("_start_total");
    expect(sqls[4]).toBe("ROLLBACK");
    expect(mockPool.connect).toHaveBeenCalledTimes(1);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
    expect(mockFindTest).not.toHaveBeenCalled();
    expect(mockDbFind).not.toHaveBeenCalled();
    expect(mockDbInsertOne).not.toHaveBeenCalled();
  });

  it("rolls back the canonical metadata transaction on lifecycle denial before acquiring the start lock", async()=>{
    mockClientQuery.mockImplementation(async sql=>({rows:String(sql).includes("SELECT t.* FROM tests t")?[{id:10,status:"draft"}]:[]}));
    const result=await invokeFinalHandler(testRouter,"POST","/:testId/start",{params:{testId:"10"},body:{}});
    expect(result).toMatchObject({statusCode:403,body:{code:"TEST_NOT_AVAILABLE"}});
    expect(mockClientQuery.mock.calls.map(([sql])=>String(sql))).toEqual(["BEGIN",expect.stringContaining("SELECT t.* FROM tests t"),"ROLLBACK"]);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
    expect(mockDbInsertOne).not.toHaveBeenCalled();
    expect(mockFindTest).not.toHaveBeenCalled();
  });

  it("releases an exact miss before resolving a number-like legacy slug", async()=>{
    mockFindTest.mockImplementationOnce(async()=>{
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
      return {id:11,status:"draft"};
    });
    const result=await invokeFinalHandler(testRouter,"POST","/:testId/start",{params:{testId:"10"},body:{}});
    expect(result).toMatchObject({statusCode:403,body:{code:"TEST_NOT_AVAILABLE"}});
    expect(mockFindTest).toHaveBeenCalledTimes(1);
    expect(mockPool.connect).toHaveBeenCalledTimes(1);
    expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
  });

  it("does not turn a canonical lookup outage into an alias retry", async()=>{
    mockClientQuery.mockImplementation(async sql=>{
      if(String(sql).includes("SELECT t.* FROM tests t"))
        throw Object.assign(new Error("DB busy"),{code:"DATABASE_BUSY"});
      return {rows:[]};
    });
    const result=await invokeFinalHandler(testRouter,"POST","/:testId/start",{params:{testId:"10"},body:{}});
    expect(result).toMatchObject({statusCode:503,body:{code:"SERVICE_UNAVAILABLE"}});
    expect(mockFindTest).not.toHaveBeenCalled();
    expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });
  it("retains a legacy public-id-like alias on optional-column absence after rollback", async()=>{
    mockClientQuery.mockImplementation(async sql=>{
      if(String(sql).includes("SELECT t.* FROM tests t"))
        throw Object.assign(new Error("column absent"),{code:"42703"});
      return {rows:[]};
    });
    mockFindTest.mockResolvedValueOnce({id:11,status:"draft"});
    const result=await invokeFinalHandler(testRouter,"POST","/:testId/start",{
      params:{testId:"tst_12345678-89ab-4def-8123-456789abcdef"},body:{},
    });
    expect(result).toMatchObject({statusCode:403,body:{code:"TEST_NOT_AVAILABLE"}});
    expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
    expect(mockFindTest).toHaveBeenCalledTimes(1);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it("fails closed for exact completed history beyond the generic 1000-row cap", async () => {
    mockFindTest.mockResolvedValue({ id: 10, status: "published", isActive: true });
    mockClientQuery.mockImplementation(async (sql) => ({
      rows: String(sql).includes("AS completed") ? [{ total: 1003, completed: 3 }] : [],
    }));
    mockCheckAttemptLimitFromCount.mockReturnValueOnce({ hasReached: true, message: "Limit reached" });
    const result = await invokeFinalHandler(testRouter, "POST", "/:testId/start", {
      params: { testId: "10" }, body: {},
    });
    expect(result).toMatchObject({ statusCode: 403, body: { code: "ATTEMPT_LIMIT_REACHED" } });
    expect(mockCheckAttemptLimitFromCount).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }), 3, expect.objectContaining({ id: 10 }));
    expect(mockClientQuery).toHaveBeenCalledWith(expect.stringContaining("COUNT(*) FILTER"), [42, 10]);
    expect(mockDbInsertOne).not.toHaveBeenCalled();
    expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
  });

  it("does not interpret a failed history query as zero attempts", async () => {
    mockFindTest.mockResolvedValue({ id: 10, status: "published", isActive: true });
    mockClientQuery.mockImplementation(async (sql) => {
      if (String(sql).includes("AS completed")) throw Object.assign(new Error("DB busy"), { code: "DATABASE_BUSY" });
      return { rows: [] };
    });
    const result = await invokeFinalHandler(testRouter, "POST", "/:testId/start", {
      params: { testId: "10" }, body: {},
    });
    expect(result).toMatchObject({ statusCode: 503, body: { code: "SERVICE_UNAVAILABLE" } });
    expect(mockDbInsertOne).not.toHaveBeenCalled();
    expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
  });

  it("BE-01 & BE-07: pins published revision BEFORE loading questions/timing/sections so draft edits cannot leak", async () => {
    // Live test row was edited in draft (duration changed 30 -> 90, title changed, sections changed)
    const liveEditedTest = {
      id: 10,
      _id: 10,
      title: "Draft Edited Title",
      status: "published",
      duration: 90,
      totalQuestions: 99,
      timingConfig: { mode: "overall" },
      isActive: true,
    };
    mockFindTest.mockResolvedValue(liveEditedTest);
    mockDbFind.mockResolvedValueOnce([
      {
        id: 164,
        testId: 10,
        status: "abandoned",
        isCompleted: false,
        is_completed: false,
      },
    ]);

    const publishedRevision = {
      id: REV_ID,
      test_id: 10,
      version_number: 1,
      status: "published",
      snapshot: {
        format: 2,
        test: {
          id: 10,
          title: "Published v1 Title",
          status: "published",
          duration: 30,
          total_questions: 1,
          marks_per_question: 2,
          negative_marking: 0.5,
          timing_config: { mode: "sectional", navigationMode: "free" },
          shuffle_questions: false,
          shuffle_options: false,
        },
        sections: [
          {
            id: 501,
            name: "Published Section A",
            duration: 30,
            time_limit: 1800,
            display_order: 1,
          },
        ],
        placements: [
          {
            question_id: 701,
            section_id: 501,
            question_number: 1,
            order_index: 1,
            marks: 2,
            negative_marks: 0.5,
            question_text: "Published v1 Question",
            options: ["4", "5"],
            option_ids: [OPT_A, OPT_B],
            correct_option_ids: [OPT_A],
            correct_option: 0,
          },
        ],
      },
    };

    mockEnsureInitialRevision.mockResolvedValue({
      id: REV_ID,
      test_id: 10,
      version_number: 1,
      status: "published",
    });
    mockGetTestRevisionById.mockResolvedValue(publishedRevision);

    // If live DB fetchTestQuestions were called, it would hit mockClientQuery for FROM questions.
    // Instead, snapshot save will be called with the revision's question!
    let insertedAttemptPayload = null;
    mockDbInsertOne.mockImplementation(async (_table, data) => {
      insertedAttemptPayload = data;
      return {
        id: 555,
        _id: 555,
        startTime: data.startTime,
        ...data,
      };
    });

    const updatedPayloads = [];
    mockDbUpdateById.mockImplementation(async (_table, _id, data) => {
      updatedPayloads.push(data);
      return { id: 555, ...data };
    });

    let snapshottedQuestions = null;
    mockClientQuery.mockImplementation(async (sql, params) => {
      if (sql.includes("FROM attempt_question_snapshots WHERE attempt_id")) {
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO attempt_question_snapshots")) {
        snapshottedQuestions = JSON.parse(params[1]);
        return { rows: [{ id: 555 }] };
      }
      return { rows: [] };
    });

    mockPoolQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("FROM attempt_question_snapshots aqs")
        ? snapshottedQuestions.map((q, i) => ({
            ...q,
            id: i + 1,
            attempt_id: 555,
          }))
        : [],
    }));
    const { statusCode, body } = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/start",
      { params: { testId: "10" }, body: { includeQuestions: true } },
    );

    expect(statusCode).toBe(200);
    expect(body.success).toBe(true);

    expect(body.action).toBe("created");
    expect(mockDbInsertOne).toHaveBeenCalledTimes(1);
    expect(body.data.preloadedQuestions).toHaveLength(1);
    expect(JSON.stringify(body.data.preloadedQuestions[0])).toContain(
      "Published v1 Question",
    );
    for (const key of [
      "correctAnswer",
      "correctOption",
      "correct_option",
      "correct_answer",
      "answer",
      "explanation",
      "metadata",
    ]) {
      expect(body.data.preloadedQuestions[0]).not.toHaveProperty(key);
    }

    // BE-07: relational test_revision_id AND metadata.testRevisionId stored at insert
    expect(insertedAttemptPayload.testRevisionId).toBe(REV_ID);
    expect(insertedAttemptPayload.test_revision_id).toBe(REV_ID);
    expect(insertedAttemptPayload.duration).toBe(30);
    expect(insertedAttemptPayload.metadata).toEqual({
      testRevisionId: REV_ID,
      testRevisionVersion: 1,
    });

    // BE-01: snapshotted questions came from v1 snapshot, NEVER from live draft DB query
    const liveQuestionsQuery = mockClientQuery.mock.calls.find(([sql]) =>
      sql.includes("FROM questions q"),
    );
    expect(liveQuestionsQuery).toBeUndefined();
    expect(snapshottedQuestions).toHaveLength(1);
    expect(snapshottedQuestions[0]).toMatchObject({
      question_id: 701,
      text: "Published v1 Question",
      section: "Published Section A",
      section_id: 501,
    });

    // BE-01: timing/sections/duration/questions in response match v1, not draft edits (duration=90, totalQuestions=99)
    expect(body.data.duration).toBe(30);
    expect(body.data.questions).toBe(1);
    expect(body.data.testRevisionId).toBe(REV_ID);
    expect(body.data.testRevisionVersion).toBe(1);
    expect(body.data.timingPolicy.mode).toBe("sectional");
    expect(body.data.timingPolicy.units).toHaveLength(1);
    expect(body.data.timingPolicy.units[0].name).toBe("Published Section A");

    // Sectional metadata seed MUST preserve testRevisionId and questionSnapshotCount
    expect(updatedPayloads).toHaveLength(2);
    expect(updatedPayloads[0]).toMatchObject({
      startTime: body.data.serverStartTime,
      startedAt: body.data.serverStartTime,
    });
    expect(updatedPayloads[1].metadata).toMatchObject({
      testRevisionId: REV_ID,
      testRevisionVersion: 1,
      questionSnapshotCount: 1,
    });
    expect(updatedPayloads[1].metadata.sectionStarts).toBeDefined();
  });

  it("returns new file-backed attempt questions from the persisted snapshot after commit", async () => {
    const test = {
      id: 10,
      _id: 10,
      status: "published",
      duration: 30,
      isActive: true,
      totalQuestions: 1,
      contentSource: "json-file",
      contentPath: "storage/tests/10.json",
    };
    mockFindTest.mockResolvedValue(test);
    mockEnsureInitialRevision.mockResolvedValue({
      id: REV_ID,
      version_number: 1,
      snapshot: { test: { ...test }, sections: [], placements: [] },
    });
    let readStarted = false;
    let resolveContent;
    mockReadTestContent.mockImplementation(() => {
      readStarted = true;
      return new Promise((resolve) => {
        resolveContent = resolve;
      });
    });
    mockDbInsertOne.mockImplementation(async (_table, data) => {
      expect(readStarted).toBe(true);
      resolveContent({
        testId: 10,
        sections: [
          {
            name: "English",
            questions: [
              {
                id: "local-1",
                questionNumber: 1,
                questionText: "File question",
                options: ["A", "B"],
                correctOption: 1,
                explanation: "Key explanation",
              },
            ],
          },
        ],
      });
      return { id: 555, _id: 555, ...data };
    });
    mockClientQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("INSERT INTO attempt_question_snapshots")
        ? [{ id: 555 }]
        : [],
    }));
    mockDbUpdateById.mockImplementation(async (_table, _id, data) => ({
      id: 555,
      ...data,
    }));
    const { statusCode, body } = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/start",
      { params: { testId: "10" }, body: { includeQuestions: true } },
    );
    expect(statusCode).toBe(200);
    expect(mockReadTestContent).toHaveBeenCalledTimes(1);
    expect(mockClientQuery.mock.calls.some(([sql]) => sql === "COMMIT")).toBe(
      true,
    );
    expect(
      mockPoolQuery.mock.calls.some(([sql]) =>
        sql.includes("FROM attempt_question_snapshots aqs"),
      ),
    ).toBe(false);
    expect(body.data.preloadedQuestions).toHaveLength(1);
    expect(body.data.preloadedQuestions[0]).toMatchObject({
      id: "local-1",
      questionText: "File question",
    });
    expect(body.data.preloadedQuestions[0]).not.toHaveProperty("correctAnswer");
    expect(JSON.stringify(body.data.preloadedQuestions)).not.toContain(
      "Key explanation",
    );
  });

  it.each([
    { body: { resumeOnly: true }, rows: [] },
    {
      body: { resumeOnly: true, resumeAttemptId: 200 },
      rows: [{ id: 201, testId: 10, userId: 42, status: "in_progress" }],
    },
    {
      body: { resumeOnly: true, resumeAttemptId: 200 },
      rows: [{ id: 200, testId: 10, userId: 42, status: "completed" }],
    },
  ])(
    "never creates a new attempt on an unavailable or stale resume",
    async ({ body, rows }) => {
      mockFindTest.mockResolvedValue({
        id: 10,
        _id: 10,
        status: "published",
        duration: 60,
        isActive: true,
      });
      mockDbFind.mockResolvedValueOnce(rows);
      const result = await invokeFinalHandler(
        testRouter,
        "POST",
        "/:testId/start",
        {
          params: { testId: "10" },
          body: { ...body, includeQuestions: true, isReattempt: true },
        },
      );
      expect(result).toMatchObject({
        statusCode: 409,
        body: { code: "ATTEMPT_RESUME_UNAVAILABLE", success: false },
      });
      expect(mockDbInsertOne).not.toHaveBeenCalled();
      expect(mockDbUpdateById).not.toHaveBeenCalled();
      expect(mockEnsureInitialRevision).not.toHaveBeenCalled();
      expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
    },
  );

  it.each([2, 1])("metadata-only resume validates the exact pinned snapshot count (%s rows)", async (count) => {
    const started = new Date().toISOString();
    const revision = { id: REV_ID, test_id: 10, version_number: 1,
      snapshot: { test: { id: 10, duration: 60, totalQuestions: 2 }, sections: [] } };
    mockFindTest.mockResolvedValue({ id: 10, _id: 10, status: "published", isActive: true, duration: 60 });
    mockDbFind.mockResolvedValueOnce([{id:200,testId:10,userId:42,status:"in_progress",startTime:started,
      testRevisionId:REV_ID,metadata:{questionSnapshotCount:2,testRevisionId:REV_ID}}]);
    mockClientQuery.mockImplementation(async sql=>({
      rows: String(sql).includes("AS requires_full_read")
        ? [{question_count:count,requires_full_read:false,revision}] : [],
    }));
    const result = await invokeFinalHandler(testRouter,"POST","/:testId/start",{
      params:{testId:"10"},body:{resumeAttemptId:200},
    });
    if (count===2) {
      expect(result).toMatchObject({statusCode:200,body:{action:"resume",data:{
        attemptId:200,questionsPinned:true,testRevisionId:REV_ID,serverStartTime:started,
      }}});
      expect(result.body.data).not.toHaveProperty("preloadedQuestions");
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
    } else {
      expect(result).toMatchObject({statusCode:409,body:{code:"REVISION_UNAVAILABLE"}});
      expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
    }
    expect(mockGetTestRevisionById).not.toHaveBeenCalled();
    expect(mockDbInsertOne).not.toHaveBeenCalled();
    expect(mockDbUpdateById).not.toHaveBeenCalled();
    expect(mockClientQuery.mock.calls.some(([sql])=>String(sql).includes("SELECT aqs.id"))).toBe(false);
  });

  it("resume-only keeps the exact in-progress attempt even with a stale reattempt flag", async () => {
    const publicId = "att_5d78ab61-5248-4102-8c8b-bc2c5be5221f";
    mockFindTest.mockResolvedValue({
      id: 10,
      _id: 10,
      status: null,
      duration: 45,
      isActive: true,
    });
    mockDbFind.mockResolvedValueOnce([
      { id: 201, testId: 10, userId: 42, status: "in_progress" },
      {
        id: 200,
        publicId,
        testId: 10,
        userId: 42,
        status: "in_progress",
        artifactHash: null,
        startTime: new Date().toISOString(),
      },
    ]);
    const result = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/start",
      {
        params: { testId: "10" },
        body: {
          resumeOnly: true,
          resumeAttemptId: publicId,
          isReattempt: true,
        },
      },
    );
    expect(result).toMatchObject({
      statusCode: 200,
      body: { success: true, action: "resume", data: { attemptId: 200 } },
    });
    expect(mockDbInsertOne).not.toHaveBeenCalled();
    expect(mockDbUpdateById).not.toHaveBeenCalled();
    expect(mockEnsureInitialRevision).not.toHaveBeenCalled();
  });

  it("rolls back start when a published sectional revision has no timing units", async () => {
    const test = {
      id: 10,
      _id: 10,
      status: "published",
      duration: 30,
      isActive: true,
    };
    mockFindTest.mockResolvedValue(test);
    mockEnsureInitialRevision.mockResolvedValue({
      id: REV_ID,
      version_number: 1,
      snapshot: {
        test: { ...test, timing_config: { mode: "sectional" } },
        sections: [],
        placements: [
          {
            question_id: 701,
            question_text: "Q",
            options: ["A", "B"],
            correct_option: 0,
          },
        ],
      },
    });
    mockDbInsertOne.mockImplementation(async (_table, data) => ({
      id: 555,
      ...data,
    }));
    mockDbUpdateById.mockImplementation(async (_table, _id, data) => ({
      id: 555,
      ...data,
    }));
    mockClientQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("INSERT INTO attempt_question_snapshots")
        ? [{ id: 555 }]
        : [],
    }));
    const result = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/start",
      {
        params: { testId: "10" },
        body: { includeQuestions: true },
      },
    );
    expect(result).toMatchObject({
      statusCode: 409,
      body: { code: "TIMING_CONFIGURATION_INVALID" },
    });
    expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
    expect(mockPublishEvent).not.toHaveBeenCalled();
  });

  it("BE-02: fails closed (rolls back, does not swallow) when revision pinning fails on a published test", async () => {
    mockFindTest.mockResolvedValue({
      id: 11,
      _id: 11,
      status: "published",
      duration: 60,
      isActive: true,
    });
    mockEnsureInitialRevision.mockRejectedValue(
      new Error("revision store unavailable"),
    );

    const { statusCode, body } = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/start",
      { params: { testId: "11" } },
    );

    expect(statusCode).toBe(500);
    expect(body.success).toBe(false);
    expect(mockDbInsertOne).not.toHaveBeenCalled();
    expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
  });

  it("BE-02: fails closed with 409 REVISION_UNAVAILABLE if published test returns no revision", async () => {
    mockFindTest.mockResolvedValue({
      id: 12,
      _id: 12,
      status: "published",
      duration: 60,
      isActive: true,
    });
    mockEnsureInitialRevision.mockResolvedValue(null);

    const { statusCode, body } = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/start",
      { params: { testId: "12" } },
    );

    expect(statusCode).toBe(409);
    expect(body.success).toBe(false);
    expect(body.code).toBe("REVISION_UNAVAILABLE");
    expect(mockDbInsertOne).not.toHaveBeenCalled();
    expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
  });

  it("BE-02 legacy compatibility: non-published legacy tests still start on live config when no revision exists", async () => {
    mockFindTest.mockResolvedValue({
      id: 13,
      _id: 13,
      status: null,
      duration: 45,
      totalQuestions: 0,
      isActive: true,
    });
    mockEnsureInitialRevision.mockResolvedValue(null);
    mockDbInsertOne.mockImplementation(async (_table, data) => ({
      id: 600,
      _id: 600,
      startTime: data.startTime,
      ...data,
    }));

    const { statusCode, body } = await invokeFinalHandler(
      testRouter,
      "POST",
      "/:testId/start",
      { params: { testId: "13" } },
    );

    expect(statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.duration).toBe(45);
    expect(body.data.testRevisionId).toBeNull();
  });

  it("BE-07: loads pinned revision via relational test_revision_id on deadlines even when metadata lacks testRevisionId", async () => {
    mockFindTest.mockResolvedValue({
      id: 14,
      _id: 14,
      status: "published",
      duration: 90,
      isActive: true,
    });
    mockFindEntityByIdentifier.mockResolvedValue({
      id: 777,
      userId: 42,
      testId: 14,
      test_revision_id: REV_ID,
      metadata: {},
      startTime: new Date().toISOString(),
    });
    mockGetTestRevisionById.mockResolvedValue({
      id: REV_ID,
      version_number: 2,
      snapshot: {
        test: { duration: 40, timing_config: { mode: "overall" } },
        sections: [],
      },
    });

    const { statusCode, body } = await invokeFinalHandler(
      testRouter,
      "GET",
      "/:testId/attempts/:attemptId/deadlines",
      { params: { testId: "14", attemptId: "777" } },
    );

    expect(statusCode).toBe(200);
    expect(body.data.revisionId).toBe(REV_ID);
    expect(body.data.revisionVersion).toBe(2);
    expect(mockGetTestRevisionById).toHaveBeenCalledWith(
      expect.anything(),
      REV_ID,
    );
  });

  it("BE-05 & BE-07: migration 182 DDL adds attempts.test_revision_id backfill/FK/index and enforces question option UUID uniqueness", () => {
    const migrationPath = path.resolve(
      __dirname,
      "../infrastructure/database/migrations/182_attempt_test_revision_and_option_identity.sql",
    );
    const sql = fs.readFileSync(migrationPath, "utf8");

    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS test_revision_id uuid/i);
    expect(sql).toMatch(/a\.metadata->>'testRevisionId'/);
    expect(sql).toMatch(/attempts_test_revision_id_fkey/);
    expect(sql).toMatch(/idx_attempts_test_revision_id/);
    expect(sql).toMatch(/enforce_question_option_identity/);
    expect(sql).toMatch(/must be unique per question/);
    expect(sql).toMatch(/must be valid UUIDs/);
  });
});

describe("Answer save receipts and section transactions", () => {
  const lastSavedAt = "2026-12-12T05:00:00.000Z";
  const row = () => ({
    id: 200,
    user_id: 42,
    test_id: 10,
    status: "in_progress",
    started_at: new Date().toISOString(),
    client_seq: 12,
    metadata: { answerSave: { savedAt: lastSavedAt } },
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFindTest.mockResolvedValue({
      id: 10,
      duration: 60,
      isActive: true,
      timingConfig: { mode: "overall" },
    });
    mockFindEntityByIdentifier.mockImplementation(async (_db, collection) =>
      collection === "attempts" ? row() : null,
    );
    mockClientQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("FOR UPDATE") ? [row()] : [],
    }));
    mockDbUpdateById.mockResolvedValue({ id: 200 });
    mockDbFind.mockResolvedValue([]);
  });

  const save = (overrides = {}) =>
    invokeFinalHandler(testRouter, "put", "/:testId/autosave", {
      params: { testId: 10 },
      body: {
        attemptId: 200,
        answers: [],
        markedForReview: [],
        timeSpent: 2,
        baseClientSeq: 12,
        clientSeq: 13,
        ...overrides,
      },
    });

  const publicAttemptId = "att_01234567-89ab-4def-8123-456789abcdef";
  const modernRevision = {
    id: REV_ID,
    version_number: 1,
    snapshot: {
      test: { duration: 60, timing_config: { mode: "overall" } },
      sections: [],
    },
  };
  const modernRow = () => ({
    ...row(),
    test_revision_id: REV_ID,
    metadata: {
      questionSnapshotCount: 1,
      testRevisionId: REV_ID,
      answerSave: { savedAt: lastSavedAt },
    },
  });
  const joinedTest = { id: 10, duration: 60, is_active: true };

  it("saves canonical attempt answers from one locked pair without preliminary lookups or revision reads", async () => {
    mockClientQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("FOR UPDATE OF a")
        ? [{ attempt: modernRow(), test: joinedTest, revision: modernRevision }]
        : [],
    }));
    const result = await save({
      attemptId: publicAttemptId,
      answers: [{ questionId: "701", selectedOption: 1 }],
    });
    expect(result.statusCode).toBe(200);
    expect(mockFindTest).not.toHaveBeenCalled();
    expect(mockFindEntityByIdentifier).not.toHaveBeenCalled();
    expect(mockGetTestRevisionById).not.toHaveBeenCalled();
    expect(mockDbUpdateById).toHaveBeenCalledWith(
      "attempts",
      200,
      expect.objectContaining({
        answers: [{ questionId: 701, selectedOption: 1 }],
      }),
      mockClient,
    );
    expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
  });

  it("preserves UUID file-local answers from the locked revision without any bank alias lookups", async () => {
    const uuid = "01234567-89ab-4def-8123-456789abcdef";
    mockClientQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("FOR UPDATE OF a")
        ? [
            {
              attempt: modernRow(),
              test: joinedTest,
              revision: {
                ...modernRevision,
                snapshot: {
                  ...modernRevision.snapshot,
                  test: {
                    ...modernRevision.snapshot.test,
                    content_source: "json-file",
                  },
                },
              },
            },
          ]
        : [],
    }));
    const answers = [{ questionId: uuid, selectedOption: 1 }];
    expect(
      (await save({ attemptId: publicAttemptId, answers })).statusCode,
    ).toBe(200);
    expect(mockFindEntityByIdentifier).not.toHaveBeenCalled();
    expect(mockClientQuery.mock.calls.map(([sql]) => sql)).not.toEqual(
      expect.arrayContaining([
        expect.stringContaining("FROM attempt_question_snapshots"),
        expect.stringContaining("FROM questions"),
      ]),
    );
    expect(mockDbUpdateById).toHaveBeenCalledWith(
      "attempts",
      200,
      expect.objectContaining({ answers }),
      mockClient,
    );
  });

  it("resolves nonnumeric bank aliases in one snapshot query on the locked client", async () => {
    const questionId = "qst_01234567-89ab-4def-8123-456789abcdef";
    mockClientQuery.mockImplementation(async (sql) => {
      if (sql.includes("FOR UPDATE OF a"))
        return {
          rows: [
            {
              attempt: modernRow(),
              test: joinedTest,
              revision: modernRevision,
            },
          ],
        };
      if (sql.includes("FROM attempt_question_snapshots"))
        return {
          rows: [
            {
              question_id: 701,
              public_id: questionId,
              metadata: { snapshotFormat: 2, publicQuestionId: questionId },
            },
          ],
        };
      return { rows: [] };
    });
    expect(
      (
        await save({
          attemptId: publicAttemptId,
          answers: [{ questionId, selectedOption: 0 }],
        })
      ).statusCode,
    ).toBe(200);
    expect(mockFindEntityByIdentifier).not.toHaveBeenCalled();
    expect(
      mockClientQuery.mock.calls.filter(([sql]) =>
        sql.includes("FROM attempt_question_snapshots"),
      ),
    ).toHaveLength(1);
    expect(mockDbUpdateById).toHaveBeenCalledWith(
      "attempts",
      200,
      expect.objectContaining({
        answers: [{ questionId: 701, selectedOption: 0 }],
      }),
      mockClient,
    );
  });

  it.each([
    [{ user_id: 99 }, 403],
    [{ test_id: 99 }, 404],
    [{ status: "abandoned" }, 400],
  ])(
    "rejects canonical locked pair before saving when invalid (%j)",
    async (override, expected) => {
      mockClientQuery.mockImplementation(async (sql) => ({
        rows: sql.includes("FOR UPDATE OF a")
          ? [
              {
                attempt: { ...modernRow(), ...override },
                test: joinedTest,
                revision: modernRevision,
              },
            ]
          : [],
      }));
      expect((await save({ attemptId: publicAttemptId })).statusCode).toBe(
        expected,
      );
      expect(mockDbUpdateById).not.toHaveBeenCalled();
      expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
    },
  );

  it("returns a committed receipt for the exact canonical pair without regrading", async () => {
    mockPoolQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("to_jsonb(a) AS attempt")
        ? [
            {
              attempt: {
                ...modernRow(),
                status: "completed",
                is_completed: true,
                submitted_at: new Date().toISOString(),
              },
              test: joinedTest,
              revision: modernRevision,
            },
          ]
        : [],
    }));
    const result = await invokeFinalHandler(
      testRouter,
      "put",
      "/:testId/submit",
      {
        params: { testId: 10 },
        body: { attemptId: publicAttemptId, answers: [], timeSpent: 1 },
      },
    );
    expect(result).toMatchObject({
      statusCode: 200,
      body: { data: { status: "already_submitted" } },
    });
    expect(mockFindEntityByIdentifier).not.toHaveBeenCalled();
    expect(mockDbUpdateById).not.toHaveBeenCalled();
  });

  it("reads only this test's status and mode metadata for the instruction policy", async () => {
    mockPoolQuery.mockResolvedValue({ rows: [
      { id: 11, test_id: 10, status: "in_progress", is_completed: false, completed_count: 1500 },
    ] });
    const result = await invokeFinalHandler(
      testRouter,
      "get",
      "/:testId/policy",
      {
        params: { testId: 10 },
      },
    );
    expect(result.statusCode).toBe(200);
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("COUNT(*)::int AS completed_count"), [42, 10],
    );
    expect(mockPoolQuery.mock.calls[0][0]).toContain("AND status = 'in_progress'");
    expect(mockDbFind).not.toHaveBeenCalled();
    expect(result.body.data.canResume).toBe(true);
  });

  it("does not advertise an adaptive attempt as a standard resumption", async () => {
    mockPoolQuery.mockResolvedValue({ rows: [
      {
        id: 11, test_id: 10, status: "in_progress", is_completed: false,
        metadata: { adaptiveSession: true }, completed_count: 0,
      },
    ] });
    const result = await invokeFinalHandler(
      testRouter,
      "get",
      "/:testId/policy",
      {
        params: { testId: 10 },
      },
    );
    expect(result.statusCode).toBe(200);
    expect(result.body.data.canResume).toBe(false);
  });

  it("refuses standard autosave for a locked adaptive attempt", async () => {
    const adaptive = { ...row(), metadata: { adaptiveSession: true } };
    mockClientQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("FOR UPDATE") ? [adaptive] : [],
    }));
    const result = await save();
    expect(result).toMatchObject({
      statusCode: 409,
      body: { code: "ADAPTIVE_ATTEMPT" },
    });
    expect(mockDbUpdateById).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "rejects abandoned rows rather than falsely submitting (completed=%s)",
    async (flag) => {
      const abandoned = {
        ...row(),
        status: "abandoned",
        is_completed: flag,
        submitted_at: new Date().toISOString(),
      };
      mockFindEntityByIdentifier.mockImplementation(async (_db, collection) =>
        collection === "attempts" ? abandoned : null,
      );
      const result = await invokeFinalHandler(
        testRouter,
        "put",
        "/:testId/submit",
        {
          params: { testId: 10 },
          body: { attemptId: 200, answers: [], timeSpent: 1 },
        },
      );
      expect(result).toMatchObject({
        statusCode: 409,
        body: { success: false, code: "ATTEMPT_CLOSED" },
      });
      expect(mockDbUpdateById).not.toHaveBeenCalled();
    },
  );

  it("returns exact committed receipt on a retry even after deadline", async () => {
    const completed = {
      ...row(),
      status: "completed",
      is_completed: true,
      started_at: new Date(Date.now() - 10_000_000).toISOString(),
      submitted_at: new Date().toISOString(),
    };
    mockFindEntityByIdentifier.mockImplementation(async (_db, collection) =>
      collection === "attempts" ? completed : null,
    );
    const result = await invokeFinalHandler(
      testRouter,
      "put",
      "/:testId/submit",
      {
        params: { testId: 10 },
        body: { attemptId: 200, answers: [], timeSpent: 1 },
      },
    );
    expect(result).toMatchObject({
      statusCode: 200,
      body: {
        success: true,
        data: { attemptId: 200, status: "already_submitted" },
      },
    });
    expect(mockDbUpdateById).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "uses the same submit receipt time for attempt, result row and response (compact=%s)",
    async (receiptOnly) => {
      const receivedAt = Date.now();
      const clock = jest.spyOn(Date, "now").mockReturnValue(receivedAt);
      const attempt = {
        ...row(),
        userId: 42,
        testId: 10,
        started_at: new Date(receivedAt - 58_000).toISOString(),
      };
      mockFindEntityByIdentifier.mockImplementation(async (_db, collection) =>
        collection === "attempts" ? attempt : null,
      );
      mockFindTest.mockImplementationOnce(async () => {
        clock.mockReturnValue(receivedAt + 20_000);
        return { id: 10, duration: 60, isActive: true, totalQuestions: 1 };
      });
      mockClientQuery.mockImplementation(async (sql) => ({
        rows: sql.includes("FOR UPDATE") ? [attempt] : [],
      }));
      mockPoolQuery.mockImplementation(async (sql) => ({
        rows: sql.includes("FROM attempt_question_snapshots")
          ? [
              {
                id: 1,
                question_id: 9,
                metadata: { snapshotFormat: 2 },
                options: ["A", "B"],
              },
            ]
          : [],
      }));
      try {
        const result = await invokeFinalHandler(
          testRouter,
          "put",
          "/:testId/submit",
          {
            params: { testId: 10 },
            body: { attemptId: 200, answers: [], timeSpent: 26, receiptOnly },
          },
        );
        expect(result.body).toMatchObject({
          success: true,
          data: { timeSpent: 58, isCompleted: true },
        });
        if (receiptOnly) {
          expect(result.body.data).not.toHaveProperty("answers");
          expect(result.body.data).not.toHaveProperty("metadata");
          expect(result.body.data).toMatchObject({
            correct: 0,
            status: "completed",
            userId: 42,
          });
        } else {
          expect(result.body.data).toHaveProperty("answers");
        }
        expect(mockDbUpdateById).toHaveBeenCalledWith(
          "attempts",
          200,
          expect.objectContaining({ timeSpent: 58 }),
          mockClient,
        );
        expect(mockClientQuery).toHaveBeenCalledWith(
          expect.stringContaining("INSERT INTO results"),
          [200, 42, 10, null, 0, expect.any(Number), 0, 58],
        );
        expect(mockClientQuery.mock.calls.map(([sql]) => sql)).not.toEqual(
          expect.arrayContaining([
            expect.stringContaining("SELECT id FROM results"),
          ]),
        );
        expect(mockClientQuery.mock.calls.map(([sql]) => sql)).not.toEqual(
          expect.arrayContaining([
            expect.stringContaining("FROM attempt_question_snapshots"),
          ]),
        );
      } finally {
        clock.mockRestore();
      }
    },
  );

  it("finishes the pool-backed section lookups before reserving the write client", async () => {
    const result = await invokeFinalHandler(
      testRouter,
      "post",
      "/:testId/attempts/:attemptId/sections/:sectionKey/start",
      { params: { testId: "10", attemptId: "200", sectionKey: "501" } },
    );
    expect(result.statusCode).toBe(200);
    expect(result.body.data.sectionKey).toBe("501");
    expect(mockPool.connect).toHaveBeenCalledTimes(1);
    const [checkout] = mockPool.connect.mock.invocationCallOrder;
    for (const lookup of [mockFindTest, mockFindEntityByIdentifier]) {
      expect(lookup.mock.invocationCallOrder[0]).toBeLessThan(checkout);
    }
    expect(mockClientQuery).toHaveBeenCalledWith(
      expect.stringContaining("FOR UPDATE"),
      [200],
    );
    expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ test_id: 11 }, 404, undefined],
    [{ status: "abandoned" }, 409, "ATTEMPT_CLOSED"],
    [{ status: "paused" }, 409, "ATTEMPT_PAUSED"],
    [{ is_deleted: true }, 409, "ATTEMPT_CLOSED"],
  ])(
    "rejects section start when locked row is unavailable (%j)",
    async (overrides, statusCode, code) => {
      mockClientQuery.mockImplementation(async (sql) => ({
        rows: sql.includes("FOR UPDATE") ? [{ ...row(), ...overrides }] : [],
      }));
      const result = await invokeFinalHandler(
        testRouter,
        "post",
        "/:testId/attempts/:attemptId/sections/:sectionKey/start",
        { params: { testId: "10", attemptId: "200", sectionKey: "501" } },
      );
      expect(result.statusCode).toBe(statusCode);
      if (code) expect(result.body.code).toBe(code);
      expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
      expect(mockDbUpdateById).not.toHaveBeenCalled();
    },
  );

  it("validates autosave deadline using trusted receipt rather than DB queue time", async () => {
    const receipt = Date.now() - 120_000;
    const attempt = {
      ...row(),
      started_at: new Date(receipt - 3_590_000).toISOString(),
    };
    mockClientQuery.mockImplementation(async (sql) => ({
      rows: sql.includes("FOR UPDATE") ? [attempt] : [],
    }));
    const args = {
      params: { testId: 10 },
      body: {
        attemptId: 200,
        answers: [],
        timeSpent: 1,
        baseClientSeq: 12,
        clientSeq: 13,
      },
    };
    const timely = await invokeFinalHandler(
      testRouter,
      "put",
      "/:testId/autosave",
      { ...args, assessmentReceivedAtMs: receipt },
    );
    expect(timely.statusCode).toBe(200);
    const late = await invokeFinalHandler(
      testRouter,
      "put",
      "/:testId/autosave",
      { ...args, assessmentReceivedAtMs: Date.now() },
    );
    expect(late).toMatchObject({
      statusCode: 409,
      body: { code: "TEST_EXPIRED" },
    });
    expect(mockDbUpdateById).toHaveBeenCalledTimes(1);
  });

  it("atomically saves final answer snapshot and starts the next timed section", async () => {
    const firstStart = new Date(Date.now() - 30_000).toISOString();
    const attempt = {
      ...row(),
      started_at: firstStart,
      test_revision_id: REV_ID,
      metadata: {
        questionSnapshotCount: 1,
        sectionStarts: { 501: firstStart },
        currentSectionKey: "501",
        lastSectionStartedAt: firstStart,
      },
    };
    const answers = [{ questionId: 701, questionIndex: 0, selectedOption: 0 }];
    mockGetTestRevisionById.mockResolvedValue({
      id: REV_ID,
      snapshot: {
        test: {
          timing_config: { mode: "sectional", navigationMode: "locked" },
          duration: 60,
        },
        sections: [
          { id: 501, name: "Math", time_limit: 600 },
          { id: 502, name: "English", time_limit: 600 },
        ],
      },
    });
    mockClientQuery.mockImplementation(async (sql) => {
      if (sql.includes("FOR UPDATE")) return { rows: [attempt] };
      if (sql.includes("FROM attempt_question_snapshots"))
        return {
          rows: [
            {
              question_id: 701,
              section_id: 501,
              metadata: { snapshotFormat: 2 },
            },
          ],
        };
      return { rows: [] };
    });
    const result = await save({
      answers,
      currentSection: "502",
      transitionSection: true,
    });
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({
      success: true,
      clientSeq: 13,
      transition: { sectionKey: "502", startedAt: expect.any(String) },
    });
    expect(mockDbUpdateById).toHaveBeenCalledTimes(1);
    expect(mockDbUpdateById).toHaveBeenCalledWith(
      "attempts",
      200,
      expect.objectContaining({
        answers,
        metadata: expect.objectContaining({
          currentSectionKey: "502",
          sectionStarts: {
            501: firstStart,
            502: result.body.transition.startedAt,
          },
        }),
      }),
      mockClient,
    );
    expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
    const stale = await save({
      answers,
      currentSection: "502",
      transitionSection: true,
      baseClientSeq: 11,
    });
    expect(stale.body.skipped).toBe("stale_autosave");
    expect(stale.body.transition).toBeUndefined();
    expect(mockDbUpdateById).toHaveBeenCalledTimes(1);
  });

  it("saves numeric answers without per-question reads or a second client for pinned sections", async () => {
    const answers = [
      { questionId: 701, questionIndex: 0, selectedOption: 0 },
      { questionId: 702, questionIndex: 1, selectedOption: [1, 2] },
    ];
    const attempt = {
      ...row(),
      test_revision_id: REV_ID,
      metadata: { questionSnapshotCount: answers.length },
    };
    mockGetTestRevisionById.mockResolvedValue({
      id: REV_ID,
      snapshot: {
        test: { timing_config: { mode: "sectional" }, duration: 60 },
        sections: [{ id: 501, name: "Math", time_limit: 600 }],
      },
    });
    mockClientQuery.mockImplementation(async (sql) => {
      if (sql.includes("FOR UPDATE")) return { rows: [attempt] };
      if (sql.includes("FROM attempt_question_snapshots")) {
        return {
          rows: answers.map(({ questionId }) => ({
            question_id: questionId,
            section_id: 501,
            metadata: { snapshotFormat: 2 },
          })),
        };
      }
      return { rows: [] };
    });

    const result = await save({ answers, sectionTimers: { 501: 2 } });
    expect(result.statusCode).toBe(200);
    expect(mockFindEntityByIdentifier).toHaveBeenCalledTimes(1);
    expect(mockFindEntityByIdentifier.mock.calls[0][1]).toBe("attempts");
    expect(mockPool.connect).toHaveBeenCalledTimes(1);
    expect(mockPoolQuery).not.toHaveBeenCalled();
    expect(mockGetTestRevisionById).toHaveBeenCalledWith(mockClient, REV_ID, {
      includePlacements: false,
    });
    expect(mockClientQuery).toHaveBeenCalledWith(
      expect.stringContaining("FROM attempt_question_snapshots"),
      [200],
    );
    expect(mockDbUpdateById).toHaveBeenCalledWith(
      "attempts",
      200,
      expect.objectContaining({ answers, sectionTimers: { 501: 2 } }),
      mockClient,
    );
    expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it("keeps string alias resolution and preserves unmatched answer IDs", async () => {
    mockFindEntityByIdentifier.mockImplementation(
      async (_db, collection, id) => {
        if (collection === "attempts") return row();
        return id === "007" ? { id: 7 } : null;
      },
    );
    const answers = [
      { questionId: "007", selectedOption: 1 },
      { questionId: "008", textAnswer: "unchanged" },
    ];
    const result = await save({ answers });
    expect(result.statusCode).toBe(200);
    expect(
      mockFindEntityByIdentifier.mock.invocationCallOrder.at(-1),
    ).toBeLessThan(mockPool.connect.mock.invocationCallOrder[0]);
    expect(mockDbUpdateById.mock.calls[0][2].answers).toEqual([
      { ...answers[0], questionId: 7 },
      answers[1],
    ]);
  });

  it("acknowledges the new revision and records the answer timestamp only after commit", async () => {
    const result = await save();
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({
      success: true,
      clientSeq: 13,
      savedAt: expect.any(String),
    });
    const [, , updated] = mockDbUpdateById.mock.calls[0];
    expect(updated).toMatchObject({
      answers: [],
      markedForReview: [],
      client_seq: 13,
      metadata: { answerSave: { savedAt: result.body.savedAt } },
    });
    expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
  });

  it("reports a changed base revision without accepting the save", async () => {
    const result = await save({ baseClientSeq: 11 });
    expect(result.body).toMatchObject({
      skipped: "stale_autosave",
      clientSeq: 12,
      savedAt: lastSavedAt,
    });
    expect(mockDbUpdateById).not.toHaveBeenCalled();
    expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
  });
});

describe("staging artifact owner and result availability", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFindTest.mockResolvedValue({ id: 10, _id: 10, status: "published" });
    mockPoolQuery.mockResolvedValue({ rows: [] });
    mockClientQuery.mockResolvedValue({ rows: [] });
    mockDbFind.mockImplementation(async (collection) =>
      collection === "results"
        ? [
            {
              id: 999,
              attemptId: 200,
              testId: 10,
              userId: 42,
              isCompleted: true,
              createdAt: new Date().toISOString(),
            },
          ]
        : [],
    );
  });
  it("rejects a result-row link to another owner before any snapshot read", async () => {
    mockFindEntityByIdentifier.mockResolvedValue({
      id: 200,
      userId: 99,
      testId: 10,
      isCompleted: true,
      status: "completed",
    });
    const result = await invokeFinalHandler(
      testRouter,
      "GET",
      "/:testId/result",
      { params: { testId: "10" } },
    );
    expect(result.statusCode).toBe(404);
    expect(
      mockPoolQuery.mock.calls.some(([sql]) =>
        String(sql).includes("attempt_question_snapshots"),
      ),
    ).toBe(false);
  });
  it("returns 409 for an owned completed attempt whose artifact is missing", async () => {
    mockFindEntityByIdentifier.mockResolvedValue({
      id: 200,
      userId: 42,
      testId: 10,
      isCompleted: true,
      status: "completed",
      artifactHash: "a".repeat(64),
      metadata: { artifactSnapshot: true, questionSnapshotCount: 2 },
    });
    const result = await invokeFinalHandler(
      testRouter,
      "GET",
      "/:testId/result",
      { params: { testId: "10" } },
    );
    expect(result).toMatchObject({
      statusCode: 409,
      body: { code: "REVISION_UNAVAILABLE" },
    });
    expect(
      mockPoolQuery.mock.calls.some(([sql]) =>
        String(sql).includes("a.user_id=$5 AND a.test_id=$6"),
      ),
    ).toBe(true);
  });
  it("strips private artifact markers recursively before public serialization", async () => {
    const { publicIdResponseMiddleware } =
      await import("../middleware/public-id-response.middleware.js");
    const original = jest.fn();
    const res = { json: original };
    publicIdResponseMiddleware({}, res, () => {});
    res.json({
      data: {
        id: 200,
        artifact_hash: "hash",
        artifactHash: "hash",
        metadata: { artifactSnapshot: true, questionSnapshotCount: 2 },
        questions: [
          {
            sourcePlacementOrdinal: 1,
            content_ordinal: 1,
            questionText: "Safe",
          },
        ],
      },
    });
    expect(original).toHaveBeenCalledWith({
      data: {
        id: 200,
        metadata: { questionSnapshotCount: 2 },
        questions: [{ questionText: "Safe" }],
      },
    });
  });
});

describe("adaptive result isolation", () => {
  const standard = {
    id: 100,
    userId: 42,
    testId: 10,
    status: "completed",
    isCompleted: true,
    submittedAt: "2026-12-01T00:00:00Z",
    score: 2,
    totalMarks: 2,
    correct: 1,
    wrong: 0,
    metadata: { questionSnapshotCount: 1 },
  };
  const adaptive = {
    ...standard,
    id: 200,
    submittedAt: "2026-12-25T00:00:00Z",
    metadata: { adaptiveSession: true },
  };
  const historicalQuestion = {
    id: 990,
    attempt_id: 100,
    question_id: 501,
    text: "Historical standard question",
    options: ["A", "B"],
    correct_answer: 0,
    question_number: 1,
    marks: 2,
    negative_marks: 0.5,
    question_type: "single_correct",
    metadata: {
      snapshotFormat: 2,
      answerKey: 0,
      optionIds: ["option-a", "option-b"],
      answerOptionIds: ["option-a"],
    },
  };

  const latestResult = () =>
    invokeFinalHandler(testRouter, "GET", "/:testId/result", {
      params: { testId: "10" },
    });

  const exactResult = (id) =>
    invokeFinalHandler(testRouter, "GET", "/:testId/result/:attemptId", {
      params: { testId: "10", attemptId: String(id) },
    });

  const snapshotCalls = () =>
    mockPoolQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("FROM attempt_question_snapshots aqs"),
    );

  const standardSnapshot = (sql, params) =>
    String(sql).includes("FROM attempt_question_snapshots aqs") &&
    String(params?.[0]) === "100"
      ? { rows: [historicalQuestion] }
      : { rows: [] };

  beforeEach(() => {
    jest.clearAllMocks();
    mockFindTest.mockResolvedValue({
      id: 10,
      _id: 10,
      status: "published",
      title: "Standard result",
      duration: 60,
    });
    mockPoolQuery.mockImplementation(async (sql, params) =>
      standardSnapshot(sql, params),
    );
    mockClientQuery.mockResolvedValue({ rows: [] });
    mockDbFind.mockResolvedValue([]);
    mockFindEntityByIdentifier.mockImplementation(
      async (_db, collection, identifier) =>
        collection !== "attempts"
          ? null
          : String(identifier) === "200"
            ? adaptive
            : String(identifier) === "100"
              ? standard
              : null,
    );
  });

  it.each([
    { adaptiveSession: true },
    { adaptiveSession: "true" },
    {
      startingDifficulty: "medium",
      questionHistory: [],
      difficultyHistory: [],
    },
  ])(
    "rejects completed adaptive attempt metadata %p before fetching questions",
    async (metadata) => {
      mockFindEntityByIdentifier.mockResolvedValue({
        ...adaptive,
        metadata,
      });
      const result = await exactResult(200);
      expect(result).toMatchObject({
        statusCode: 409,
        body: { success: false, code: "ADAPTIVE_ATTEMPT" },
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
      expect(mockReadTestContent).not.toHaveBeenCalled();
    },
  );

  it("keeps exact historical standard results available", async () => {
    const result = await exactResult(100);
    expect(result).toMatchObject({
      statusCode: 200,
      body: {
        success: true,
        data: {
          attemptId: 100,
          score: 2,
          questions: [
            { questionText: "Historical standard question", correctOption: 0 },
          ],
        },
      },
    });
    expect(snapshotCalls()[0][1]).toEqual([100]);
  });

  it("selects the older standard attempt when a newer adaptive result exists", async () => {
    mockPoolQuery.mockImplementation(async (sql, params) => {
      if (
        String(sql).includes("SELECT *") &&
        String(sql).includes("FROM attempts")
      ) {
        // Emulate the SQL LIMIT and its null-safe metadata predicate.
        const filtersAdaptive =
          sql.includes("AND NOT COALESCE((") &&
          sql.includes("metadata->>'adaptiveSession'") &&
          sql.includes("metadata ? 'startingDifficulty'") &&
          sql.includes("jsonb_typeof(metadata->'questionHistory')") &&
          sql.includes("jsonb_typeof(metadata->'difficultyHistory')");
        return { rows: [filtersAdaptive ? standard : adaptive] };
      }
      return standardSnapshot(sql, params);
    });

    const result = await latestResult();
    expect(result).toMatchObject({
      statusCode: 200,
      body: { success: true, data: { attemptId: 100, score: 2 } },
    });
    expect(mockPoolQuery.mock.calls[0][0]).toContain("), false)");
    expect(mockDbFind).not.toHaveBeenCalled();
    expect(snapshotCalls()[0][1]).toEqual([100]);
  });

  it("skips linked adaptive results in the legacy fallback and still returns a standard attempt", async () => {
    mockDbFind.mockImplementation(async (collection) =>
      collection === "results"
        ? [
            {
              id: 999,
              attemptId: 200,
              testId: 10,
              userId: 42,
              isCompleted: true,
              createdAt: "2026-12-25T00:00:00Z",
            },
          ]
        : collection === "attempts"
          ? [standard]
          : [],
    );
    const result = await latestResult();
    expect(result).toMatchObject({
      statusCode: 200,
      body: { success: true, data: { attemptId: 100, score: 2 } },
    });
    expect(mockFindEntityByIdentifier).toHaveBeenCalledWith(
      expect.anything(),
      "attempts",
      200,
    );
    expect(snapshotCalls()[0][1]).toEqual([100]);
  });

  it("returns no standard result when every completed attempt is adaptive", async () => {
    mockDbFind.mockImplementation(async (collection) =>
      collection === "attempts"
        ? [
            adaptive,
            {
              ...adaptive,
              id: 201,
              metadata: {
                startingDifficulty: "medium",
                questionHistory: [],
                difficultyHistory: [],
              },
            },
          ]
        : [],
    );
    const result = await latestResult();
    expect(result.statusCode).toBe(404);
    expect(snapshotCalls()).toHaveLength(0);
    expect(mockReadTestContent).not.toHaveBeenCalled();
  });
});
