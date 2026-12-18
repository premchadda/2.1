import { describe, expect, jest, beforeEach } from "@jest/globals";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/jest";

// Isolated transactional PostgreSQL store supporting BEGIN/COMMIT/ROLLBACK and FOR UPDATE row locks.
const db = {
  attempts: new Map(),
  answers: new Map(),
  results: [],
  lockedRows: new Set(),
  lockWaiters: new Map(),
  commitCount: 0,
  rollbackCount: 0,
  reset(attemptRow) {
    this.attempts.clear();
    this.answers.clear();
    this.results = [];
    this.lockedRows.clear();
    this.lockWaiters.clear();
    this.commitCount = 0;
    this.rollbackCount = 0;
    if (attemptRow) {
      this.attempts.set(attemptRow.id, structuredClone(attemptRow));
    }
  },
  async acquireLock(id) {
    while (this.lockedRows.has(id)) {
      await new Promise((resolve) => {
        const list = this.lockWaiters.get(id) || [];
        list.push(resolve);
        this.lockWaiters.set(id, list);
      });
    }
    this.lockedRows.add(id);
  },
  releaseLocks(ids) {
    for (const id of ids) {
      this.lockedRows.delete(id);
      const waiters = this.lockWaiters.get(id) || [];
      this.lockWaiters.delete(id);
      for (const resolve of waiters) resolve();
    }
  },
};

const emitDomainEventMock = jest.fn(async () => {});

const mockPool = {
  connect: jest.fn(async () => {
    const heldLocks = new Set();
    let snapshotAttempts = null;
    let snapshotAnswers = null;
    let snapshotResults = null;
    return {
      heldLocks,
      query: jest.fn(async (sql, params = []) => {
        const text = String(sql).replace(/\s+/g, " ").trim().toUpperCase();
        if (text === "BEGIN") {
          snapshotAttempts = structuredClone(db.attempts);
          snapshotAnswers = structuredClone(db.answers);
          snapshotResults = structuredClone(db.results);
          return { rows: [] };
        }
        if (text === "COMMIT") {
          db.commitCount += 1;
          db.releaseLocks(heldLocks);
          heldLocks.clear();
          return { rows: [] };
        }
        if (text === "ROLLBACK") {
          db.rollbackCount += 1;
          if (snapshotAttempts) db.attempts = snapshotAttempts;
          if (snapshotAnswers) db.answers = snapshotAnswers;
          if (snapshotResults) db.results = snapshotResults;
          db.releaseLocks(heldLocks);
          heldLocks.clear();
          return { rows: [] };
        }
        if (text.includes("FROM ATTEMPTS") && text.includes("FOR UPDATE")) {
          const id = params[0];
          await db.acquireLock(id);
          heldLocks.add(id);
          const row = db.attempts.get(id);
          return { rows: row ? [structuredClone(row)] : [] };
        }
        if (text.startsWith("DELETE FROM ATTEMPT_ANSWERS")) {
          db.answers.delete(params[0]);
          return { rows: [] };
        }
        if (text.startsWith("INSERT INTO ATTEMPT_ANSWERS")) {
          db.answers.set(params[0], params);
          return { rows: [] };
        }
        if (text.startsWith("INSERT INTO RESULTS")) {
          const attemptId = params[0];
          if (!db.results.some((r) => r.attemptId === attemptId)) {
            db.results.push({ attemptId, score: params[4] });
          }
          return { rows: [] };
        }
        return { rows: [] };
      }),
      release: jest.fn(() => {
        db.releaseLocks(heldLocks);
        heldLocks.clear();
      }),
    };
  }),
};

const mockTest = {
  id: 10,
  title: "Mock Test",
  seriesId: 1,
  totalMarks: 4,
  negativeMarking: 0.5,
};

const mockQuestions = [
  { id: 101, marks: 2, negativeMarks: 0.5, correctOption: 1 },
  { id: 102, marks: 2, negativeMarks: 0.5, correctOption: 2 },
];

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: mockPool,
    dbHelpers: {},
  }),
);

jest.unstable_mockModule("../infrastructure/events/eventBus.js", () => ({
  emitDomainEvent: emitDomainEventMock,
}));

jest.unstable_mockModule("../modules/tests/test.repository.js", () => ({
  TestRepository: class {
    async findByIdentifier() {
      return mockTest;
    }
    async getQuestions() {
      return mockQuestions;
    }
  },
}));

jest.unstable_mockModule("../modules/attempts/attempt.repository.js", () => ({
  AttemptRepository: class {
    async update(id, data, _client) {
      await new Promise((resolve) => setImmediate(resolve));
      const existing = db.attempts.get(id);
      if (!existing) throw new Error("Attempt not found");
      const next = { ...existing, ...data, id };
      db.attempts.set(id, next);
      return structuredClone(next);
    }
    async insert(data, _client) {
      const id = `new-${db.attempts.size + 1}`;
      const row = { ...data, id };
      db.attempts.set(id, row);
      return structuredClone(row);
    }
    async saveAnswers(attemptId, answers, client) {
      await client.query("DELETE FROM attempt_answers WHERE attempt_id = $1", [
        attemptId,
      ]);
      if (answers.length > 0) {
        await client.query("INSERT INTO attempt_answers VALUES ($1)", [
          attemptId,
          answers,
        ]);
      }
    }
    async saveSectionScores() {}
  },
}));

const { attemptService } =
  await import("../modules/attempts/attempt.service.js");

describe("Tear PBT — Attempt Submit Transactional Consistency", () => {
  beforeEach(() => {
    emitDomainEventMock.mockClear();
    mockPool.connect.mockClear();
  });

  propTest(
    "concurrent duplicate submit on same attemptId commits exactly once and rejects the second with 409",
    property(
      gen.int({ min: 0, max: 3 }),
      gen.int({ min: 0, max: 3 }),
      async (opt1, opt2) => {
        emitDomainEventMock.mockClear();
        db.reset({
          id: "att-submit-1",
          user_id: 7,
          userId: 7,
          test_id: 10,
          status: "in_progress",
          is_completed: false,
          isCompleted: false,
        });

        const settled = await Promise.allSettled([
          attemptService.submit(7, 10, {
            attemptId: "att-submit-1",
            answers: [{ questionId: 101, selectedOption: opt1 }],
          }),
          attemptService.submit(7, 10, {
            attemptId: "att-submit-1",
            answers: [{ questionId: 101, selectedOption: opt2 }],
          }),
        ]);

        const fulfilled = settled.filter((s) => s.status === "fulfilled");
        const rejected = settled.filter((s) => s.status === "rejected");

        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].reason?.statusCode).toBe(409);
        expect(db.commitCount).toBe(1);
        expect(db.rollbackCount).toBe(1);
        expect(emitDomainEventMock).toHaveBeenCalledTimes(1);
      },
    ).example([0, 0]),
  );

  propTest(
    "submit on another user's attemptId is always rejected with 403 and leaves row untouched",
    property(
      gen.int({ min: 1, max: 50 }),
      gen.int({ min: 51, max: 100 }),
      async (ownerId, callerId) => {
        emitDomainEventMock.mockClear();
        db.reset({
          id: "att-owner-submit",
          user_id: ownerId,
          userId: ownerId,
          test_id: 10,
          status: "in_progress",
          is_completed: false,
          isCompleted: false,
          score: 0,
        });

        await expect(
          attemptService.submit(callerId, 10, {
            attemptId: "att-owner-submit",
            answers: [{ questionId: 101, selectedOption: 1 }],
          }),
        ).rejects.toMatchObject({ statusCode: 403 });

        expect(db.attempts.get("att-owner-submit").isCompleted).toBe(false);
        expect(db.commitCount).toBe(0);
        expect(db.rollbackCount).toBe(1);
      },
    ).example([1, 51]),
  );
});
