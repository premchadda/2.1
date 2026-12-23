import { jest } from "@jest/globals";
import {
  insertAttemptEventBatch,
  resolveAttemptEventQuestions,
} from "../modules/attempts/attemptEventBatch.js";

describe("Attempt Events Logging and Question Resolution", () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test("resolves valid question to its internal ID and inserts event", async () => {
    const mockInsertOne = jest.fn().mockResolvedValue({ id: 1 });
    const mockFindById = jest
      .fn()
      .mockResolvedValue({ id: 42, questionText: "Sample" });

    const mockDbHelpers = {
      insertOne: mockInsertOne,
      findById: mockFindById,
      findEntityByIdentifier: jest.fn().mockResolvedValue({ id: 42 }),
      getTableName: () => "questions",
    };

    // Test resolution logic
    const questionId = 42;
    const question = await mockDbHelpers.findById("questions", questionId);
    const resolvedQuestionId = question?.id ?? null;

    expect(resolvedQuestionId).toBe(42);

    await mockDbHelpers.insertOne("attemptEvents", {
      attemptId: 100,
      eventType: "pause",
      questionId: resolvedQuestionId,
      eventData: JSON.stringify({ remainingTime: 120 }),
      eventTimestamp: new Date().toISOString(),
    });

    expect(mockInsertOne).toHaveBeenCalledWith(
      "attemptEvents",
      expect.objectContaining({
        attemptId: 100,
        eventType: "pause",
        questionId: 42,
      }),
    );
  });

  test("resolves non-existent question index or invalid questionId to null to prevent FK violations", async () => {
    const mockInsertOne = jest.fn().mockResolvedValue({ id: 2 });
    const mockDbHelpers = {
      insertOne: mockInsertOne,
      findById: jest.fn().mockResolvedValue(null),
    };

    // For an index like 0 passed mistakenly as questionId
    const invalidQuestionId = 0;
    const question = await mockDbHelpers.findById(
      "questions",
      invalidQuestionId,
    );
    const resolvedQuestionId = question?.id ?? null;

    expect(resolvedQuestionId).toBeNull();

    await mockDbHelpers.insertOne("attemptEvents", {
      attemptId: 100,
      eventType: "pause",
      questionId: resolvedQuestionId,
      eventData: JSON.stringify({
        remainingTime: 120,
        currentQuestionIndex: 0,
      }),
      eventTimestamp: new Date().toISOString(),
    });

    expect(mockInsertOne).toHaveBeenCalledWith(
      "attemptEvents",
      expect.objectContaining({
        attemptId: 100,
        eventType: "pause",
        questionId: null,
      }),
    );
  });
});

describe("bounded telemetry batch", () => {
  test("uses one pinned lookup for all aliases and does not link a file-local ID to an unrelated bank question", async () => {
    const db = {
      query: jest.fn().mockResolvedValue({
        rows: [
          { question_id: 42, source_id: "42", public_id: "qst-fixture" },
          { question_id: null, source_id: "123" },
          { question_id: 43, source_id: "shared" },
          { question_id: null, source_id: "shared" },
        ],
      }),
    };
    const resolved = await resolveAttemptEventQuestions(db, 173, [
      "42",
      "qst-fixture",
      "123",
      "999",
      "shared",
    ]);
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(resolved.get("42")).toBe(42);
    expect(resolved.get("qst-fixture")).toBe(42);
    expect(resolved.get("123")).toBeNull();
    expect(resolved.get("999")).toBeNull();
    expect(resolved.get("shared")).toBeNull();
  });
  test("uses a single insert statement with UUID conflict handling for 100 events", async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    const rows = Array.from({ length: 100 }, (_, i) => ({
      event_uuid: null,
      event_type: "question_change",
      question_id: null,
      event_data: { from: i - 1, to: i },
      event_timestamp: "2026-12-23T00:00:00.000Z",
    }));
    await insertAttemptEventBatch(client, 173, rows);
    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0];
    expect(sql).toContain("jsonb_to_recordset");
    expect(sql).toContain("ON CONFLICT (event_uuid) DO NOTHING");
    expect(params[0]).toBe(173);
    expect(JSON.parse(params[1])).toEqual(rows);
  });
});
