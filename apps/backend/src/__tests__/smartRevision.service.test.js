import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockPoolClient = {
  query: jest.fn(),
  release: jest.fn(),
};

const mockPool = {
  connect: jest.fn().mockResolvedValue(mockPoolClient),
  query: jest.fn(),
};

const mockWeakAreaDetection = {
  getFullAnalysis: jest.fn(),
};

const mockAiGenerationLog = {
  logSuccess: jest.fn(),
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: mockPool,
    dbHelpers: {},
  }),
);

jest.unstable_mockModule(
  "../modules/analytics/weakAreaDetection.service.js",
  () => ({
    default: mockWeakAreaDetection,
  }),
);

jest.unstable_mockModule("../data/models/ai/AiGenerationLog.js", () => ({
  default: mockAiGenerationLog,
}));

const { default: smartRevisionService } =
  await import("../modules/revision/smartRevision.service.js");

describe("Smart Revision & Spaced Repetition Service", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockPool.connect.mockResolvedValue(mockPoolClient);
    mockPool.query.mockResolvedValue({ rows: [] });
    mockPoolClient.query.mockResolvedValue({ rows: [] });
  });

  describe("addToRevisionQueue", () => {
    it("inserts a new question into the revision queue with priority-based review interval", async () => {
      mockPoolClient.query.mockImplementation(async (sql) => ({
        rows: sql.includes("INSERT INTO revision_queue") ? [{ id: 5 }] : [],
      }));

      const result = await smartRevisionService.addToRevisionQueue(
        1,
        101,
        "high",
      );

      expect(result.action).toBe("added");
      expect(result.priority).toBe("high");
      expect(result.nextReview).toBeInstanceOf(Date);

      // Priority high = 2, interval = 1 day
      expect(mockPoolClient.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO revision_queue"),
        [1, 101, 2, expect.any(Date), 1, false],
      );
    });

    it("updates existing revision item priority if already queued", async () => {
      mockPoolClient.query.mockImplementation(async (sql) => ({
        rows: sql.includes("UPDATE revision_queue") ? [{ id: 5 }] : [],
      }));

      const result = await smartRevisionService.addToRevisionQueue(
        1,
        101,
        "medium",
      );

      expect(result.action).toBe("updated");
      expect(result.priority).toBe("medium");
      expect(mockPoolClient.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE revision_queue SET priority = $1"),
        [1, 1, 101, false], // medium = 1
      );
    });
  });

  describe("getDueRevisions", () => {
    it("returns questions due for review mapped with human-readable priority", async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            question_id: 201,
            priority: 2, // high
            question_text: "Solve for x",
            topic_name: "Algebra",
          },
          {
            id: 2,
            question_id: 202,
            priority: 0, // low
            question_text: "Synonym of Benevolent",
            topic_name: "Vocabulary",
          },
        ],
      });

      const due = await smartRevisionService.getDueRevisions(1);

      expect(due).toHaveLength(2);
      expect(due[0].priority).toBe("high");
      expect(due[1].priority).toBe("low");
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining("WHERE rq.user_id = $1"),
        [1, false],
      );
    });
  });

  describe("completeRevision", () => {
    it("returns null if no pending revision is found for user and question", async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });

      const result = await smartRevisionService.completeRevision(1, 999, true);
      expect(result).toBeNull();
      expect(mockPoolClient.query).toHaveBeenCalledWith(
        expect.stringContaining("due_at <= NOW()"),
        [1, 999],
      );
      expect(mockPoolClient.query).toHaveBeenCalledWith("COMMIT");
      expect(mockPoolClient.release).toHaveBeenCalled();
    });

    it("advances spaced repetition interval when remembered is true", async () => {
      const currentRevision = {
        id: 10,
        user_id: 1,
        question_id: 301,
        priority: 1, // medium
        metadata: JSON.stringify({ reviewCount: 0 }),
      };

      mockPoolClient.query.mockImplementation(async (sql) => ({
        rows: sql.includes("FOR UPDATE") ? [currentRevision] : [],
      }));

      const result = await smartRevisionService.completeRevision(1, 301, true);

      expect(result).not.toBeNull();
      expect(result.interval).toBe(7); // medium intervals: [3, 7, 14, 30, 60] -> index 1 is 7 days
      expect(result.reviewCount).toBe(1);
      expect(result.nextReview).toBeInstanceOf(Date);
    });

    it("resets interval to day 1 (or earliest interval) when remembered is false", async () => {
      const currentRevision = {
        id: 11,
        user_id: 1,
        question_id: 302,
        priority: 2, // high: [1, 3, 7, 14, 30]
        metadata: JSON.stringify({ reviewCount: 3 }),
      };

      mockPoolClient.query.mockImplementation(async (sql) => ({
        rows: sql.includes("FOR UPDATE") ? [currentRevision] : [],
      }));

      const result = await smartRevisionService.completeRevision(1, 302, false);

      expect(result.interval).toBe(1); // resets to index 0
      expect(result.reviewCount).toBe(4);
    });
  });

  it("rolls back the duplicate-clearing update if the reschedule fails", async () => {
    mockPoolClient.query.mockImplementation(async (sql) => {
      if (sql.includes("FOR UPDATE"))
        return { rows: [{ id: 10, priority: 1, review_count: 1 }] };
      if (sql.includes("due_at = $1"))
        throw new Error("synthetic write failure");
      return { rows: [] };
    });
    await expect(
      smartRevisionService.completeRevision(1, 301, true),
    ).rejects.toThrow("synthetic write failure");
    expect(mockPoolClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockPoolClient.query).not.toHaveBeenCalledWith("COMMIT");
    expect(mockPoolClient.release).toHaveBeenCalled();
  });

  it("scopes test mistake practice to canonical test evidence and excludes answer keys", async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [] });
    await smartRevisionService.getMistakePracticeQuestions(1, {
      testId: 42,
      subjectId: 3,
    });
    const [sql, params] = mockPool.query.mock.calls[0];
    expect(sql).toContain("a.test_id = $2");
    expect(sql).not.toContain("wq.source_attempt_id = $2");
    expect(sql).toContain("is_correct = false AND false");
    expect(sql).toContain("q.subject_id = $3");
    expect(sql).not.toContain("q.*");
    expect(sql).not.toContain("q.correct_option");
    expect(params).toEqual([1, 42, 3, 25, false]);
  });

  describe("getMostCommonTopics", () => {
    it("aggregates and ranks most common topics by wrong count", () => {
      const wrongList = [
        { topic_name: "Geometry" },
        { topic_name: "Algebra" },
        { topic_name: "Geometry" },
        { topic_name: "Geometry" },
        { topic_name: "Algebra" },
        { topic_name: "Trigonometry" },
      ];

      const formatted = smartRevisionService.getMostCommonTopics(wrongList);
      expect(formatted).toBe(
        "Geometry (3 wrong), Algebra (2 wrong), Trigonometry (1 wrong)",
      );
    });
  });
});
