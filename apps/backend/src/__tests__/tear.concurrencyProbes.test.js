import { describe, expect, jest, beforeEach } from "@jest/globals";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/jest";

const store = {
  attempts: new Map(),
  yieldIo: true,
  reset(row) {
    this.attempts.clear();
    if (row) this.attempts.set(row.id, structuredClone(row));
  },
};

const mockPoolQuery = jest.fn(async (sql, params = []) => {
  const normalized = String(sql).replace(/\s+/g, " ").trim().toUpperCase();
  if (normalized.startsWith("SELECT")) {
    const row = store.attempts.get(params[0]);
    if (store.yieldIo) await new Promise((resolve) => setImmediate(resolve));
    return { rows: row ? [structuredClone(row)] : [] };
  }
  if (normalized.startsWith("UPDATE ATTEMPTS")) {
    const [answersJson, currentSection, attemptId, closedStatuses] = params;
    if (store.yieldIo) await new Promise((resolve) => setImmediate(resolve));
    const row = store.attempts.get(attemptId);
    if (!row) return { rows: [] };
    if (
      row.is_completed === true ||
      closedStatuses.includes(String(row.status || "").toLowerCase())
    ) {
      return { rows: [] };
    }
    row.answers = JSON.parse(answersJson);
    row.current_section = currentSection;
    row.updated_at = new Date().toISOString();
    return { rows: [{ id: row.id }] };
  }
  return { rows: [] };
});

const mockToCamel = (row) => {
  if (!row || typeof row !== "object") return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase())] = v;
  }
  return out;
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: mockPoolQuery },
    dbHelpers: {
      toCamel: mockToCamel,
      findById: jest.fn(async (_t, id) => {
        const row = store.attempts.get(id);
        return row ? mockToCamel(structuredClone(row)) : null;
      }),
      updateById: jest.fn(async (_t, id, patch) => {
        const row = store.attempts.get(id);
        if (!row) return null;
        Object.assign(row, patch);
        return mockToCamel(structuredClone(row));
      }),
    },
  }),
);

const { clearIdempotencyCache, resolveAnswerConflict, processSyncReplay } =
  await import("../services/core/syncReplayService.js");

const BASE_TIME = 1_750_000_000_000;

describe("Tear PBT — Concurrency & Edge-Case Probes (syncReplayService)", () => {
  beforeEach(() => {
    clearIdempotencyCache();
    mockPoolQuery.mockClear();
    store.yieldIo = true;
  });

  propTest(
    "PROBE 1 — resolveAnswerConflict: identical MSQ array options should not conflict",
    property(
      gen.uniqueArray(gen.int({ min: 0, max: 3 }), {
        minLength: 1,
        maxLength: 3,
      }),
      gen.int({ min: 1, max: 5000 }),
      (opts, deltaMs) => {
        const res = resolveAnswerConflict(
          {
            selectedOption: [...opts],
            updatedAt: new Date(BASE_TIME + deltaMs).toISOString(),
          },
          {
            selectedOption: [...opts],
            updatedAt: new Date(BASE_TIME).toISOString(),
          },
        );
        expect(res.conflict).toBe(false);
      },
    ).example([[0], 1]),
  );

  propTest(
    "PROBE 2 — processSyncReplay: concurrent distinct question updates must not lose answers",
    property(
      gen.int({ min: 0, max: 3 }),
      gen.int({ min: 0, max: 3 }),
      async (optA, optB) => {
        clearIdempotencyCache();
        store.reset({
          id: "att-race",
          user_id: 1,
          status: "in_progress",
          is_completed: false,
          answers: {},
          current_section: "sec-1",
          remaining_time_seconds: 600,
        });

        await Promise.all([
          processSyncReplay("att-race", 1, {
            idempotencyKey: "k-a",
            answers: [
              {
                questionId: "q1",
                selectedOption: optA,
                timeSpent: 5,
                timestamp: new Date(BASE_TIME + 1000).toISOString(),
              },
            ],
          }),
          processSyncReplay("att-race", 1, {
            idempotencyKey: "k-b",
            answers: [
              {
                questionId: "q2",
                selectedOption: optB,
                timeSpent: 7,
                timestamp: new Date(BASE_TIME + 1000).toISOString(),
              },
            ],
          }),
        ]);

        const finalAnswers = store.attempts.get("att-race").answers;
        expect(finalAnswers.q1).toBeDefined();
        expect(finalAnswers.q2).toBeDefined();
      },
    ).example([0, 0]),
  );

  propTest(
    "PROBE 3 — processSyncReplay: concurrent identical idempotencyKey must not double-count timeSpent",
    property(
      gen.int({ min: 1, max: 30 }),
      gen.int({ min: 0, max: 3 }),
      async (timeSpent, opt) => {
        clearIdempotencyCache();
        store.reset({
          id: "att-idem",
          user_id: 1,
          status: "in_progress",
          is_completed: false,
          answers: {},
          current_section: "sec-1",
          remaining_time_seconds: 600,
        });

        const payload = {
          idempotencyKey: "same-key",
          answers: [
            {
              questionId: "q1",
              selectedOption: opt,
              timeSpent,
              timestamp: new Date(BASE_TIME + 1000).toISOString(),
            },
          ],
        };

        const [r1, r2] = await Promise.all([
          processSyncReplay("att-idem", 1, payload),
          processSyncReplay("att-idem", 1, payload),
        ]);

        const replayCount = [r1, r2].filter((r) => r.isReplay === true).length;
        expect(replayCount).toBe(1);
        expect(store.attempts.get("att-idem").answers.q1.timeSpent).toBe(
          timeSpent,
        );
      },
    ).example([1, 0]),
  );
});
