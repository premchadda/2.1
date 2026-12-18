import { describe, expect, jest, beforeEach } from "@jest/globals";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/jest";

// Isolated in-memory PostgreSQL-like store that honors lifecycle predicates on UPDATE.
const store = {
  attempts: new Map(),
  nextTickYield: false,
  reset(row) {
    this.attempts.clear();
    if (row) this.attempts.set(row.id, structuredClone(row));
  },
};

const mockPoolQuery = jest.fn(async (sql, params = []) => {
  const normalized = String(sql).replace(/\s+/g, " ").trim().toUpperCase();
  if (normalized.startsWith("SELECT")) {
    const attemptId = params[0];
    const row = store.attempts.get(attemptId);
    if (store.nextTickYield) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    return { rows: row ? [structuredClone(row)] : [] };
  }
  if (normalized.startsWith("UPDATE ATTEMPTS")) {
    const [answersJson, currentSection, attemptId, closedStatuses] = params;
    if (store.nextTickYield) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const row = store.attempts.get(attemptId);
    if (!row) return { rows: [] };
    const status = String(row.status || "").toLowerCase();
    if (row.is_completed === true || closedStatuses.includes(status)) {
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
    const camel = k.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
    out[camel] = v;
  }
  return out;
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: mockPoolQuery },
    dbHelpers: {
      toCamel: mockToCamel,
      findById: jest.fn(async (_table, id) => {
        const row = store.attempts.get(id);
        return row ? mockToCamel(structuredClone(row)) : null;
      }),
      updateById: jest.fn(async (_table, id, patch) => {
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

describe("Tear PBT — Offline Sync Replay & Conflict Resolution", () => {
  beforeEach(() => {
    clearIdempotencyCache();
    mockPoolQuery.mockClear();
    store.nextTickYield = false;
  });

  propTest(
    "resolveAnswerConflict: strictly newer server answer with different choice wins",
    property(
      gen.int({ min: 1, max: 60_000 }),
      gen.int({ min: 0, max: 3 }),
      gen.int({ min: 0, max: 3 }),
      (deltaMs, serverOpt, clientOpt, cx) => {
        cx.assume(serverOpt !== clientOpt);
        const res = resolveAnswerConflict(
          {
            selectedOption: serverOpt,
            updatedAt: new Date(BASE_TIME + deltaMs).toISOString(),
          },
          {
            selectedOption: clientOpt,
            updatedAt: new Date(BASE_TIME).toISOString(),
          },
        );
        expect(res.winner).toBe("server");
        expect(res.conflict).toBe(true);
      },
    ),
  );

  propTest(
    "resolveAnswerConflict: client wins when client timestamp >= server timestamp",
    property(
      gen.int({ min: 0, max: 60_000 }),
      gen.int({ min: 0, max: 3 }),
      gen.int({ min: 0, max: 3 }),
      (deltaMs, serverOpt, clientOpt) => {
        const res = resolveAnswerConflict(
          {
            selectedOption: serverOpt,
            updatedAt: new Date(BASE_TIME).toISOString(),
          },
          {
            selectedOption: clientOpt,
            updatedAt: new Date(BASE_TIME + deltaMs).toISOString(),
          },
        );
        expect(res.winner).toBe("client");
        expect(res.conflict).toBe(false);
      },
    ),
  );

  propTest(
    "resolveAnswerConflict: identical primitive option never flags conflict",
    property(
      gen.int({ min: 0, max: 3 }),
      gen.int({ min: -10_000, max: 10_000 }),
      (opt, offsetMs) => {
        const res = resolveAnswerConflict(
          {
            selectedOption: opt,
            updatedAt: new Date(BASE_TIME + offsetMs).toISOString(),
          },
          {
            selectedOption: opt,
            updatedAt: new Date(BASE_TIME).toISOString(),
          },
        );
        expect(res.conflict).toBe(false);
      },
    ),
  );

  propTest(
    "processSyncReplay: sequential idempotent retries process exactly once",
    property(
      gen.int({ min: 1, max: 5 }),
      gen.int({ min: 0, max: 3 }),
      gen.int({ min: 1, max: 30 }),
      async (qNum, selectedOption, timeSpent) => {
        clearIdempotencyCache();
        store.reset({
          id: "att-1",
          user_id: 42,
          status: "in_progress",
          is_completed: false,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          answers: {},
          current_section: "sec-1",
          remaining_time_seconds: 600,
        });

        const payload = {
          idempotencyKey: `idem-${qNum}-${selectedOption}-${timeSpent}`,
          answers: [
            {
              questionId: `q${qNum}`,
              selectedOption,
              timeSpent,
              timestamp: new Date(BASE_TIME + 1000).toISOString(),
            },
          ],
        };

        const first = await processSyncReplay("att-1", 42, payload);
        const second = await processSyncReplay("att-1", 42, payload);

        expect(first.success).toBe(true);
        expect(first.isReplay).toBeUndefined();
        expect(second.isReplay).toBe(true);
        expect(second.alreadyProcessed).toBe(true);
        expect(store.attempts.get("att-1").answers[`q${qNum}`].timeSpent).toBe(
          timeSpent,
        );
      },
    ),
  );

  propTest(
    "processSyncReplay: cross-user replay is always rejected with 403",
    property(
      gen.int({ min: 1, max: 100 }),
      gen.int({ min: 1, max: 100 }),
      async (ownerId, callerId, cx) => {
        cx.assume(ownerId !== callerId);
        clearIdempotencyCache();
        store.reset({
          id: "att-owner",
          user_id: ownerId,
          status: "in_progress",
          is_completed: false,
          answers: {},
          current_section: "sec-1",
          remaining_time_seconds: 600,
        });

        await expect(
          processSyncReplay("att-owner", callerId, {
            idempotencyKey: "k1",
            answers: [{ questionId: "q1", selectedOption: 0 }],
          }),
        ).rejects.toMatchObject({ statusCode: 403 });
      },
    ),
  );

  propTest(
    "processSyncReplay: closed/completed attempt always rejects replay with 409",
    property(
      gen.constantFrom(
        "submitted",
        "completed",
        "revoked",
        "expired",
        "abandoned",
      ),
      async (status) => {
        clearIdempotencyCache();
        store.reset({
          id: "att-closed",
          user_id: 7,
          status,
          is_completed: status === "completed" || status === "submitted",
          answers: { q1: { selectedOption: 1 } },
          current_section: "sec-1",
          remaining_time_seconds: 120,
        });

        await expect(
          processSyncReplay("att-closed", 7, {
            idempotencyKey: "k-closed",
            answers: [{ questionId: "q1", selectedOption: 2 }],
          }),
        ).rejects.toMatchObject({ statusCode: 409, code: "ATTEMPT_CLOSED" });
        expect(store.attempts.get("att-closed").answers.q1.selectedOption).toBe(
          1,
        );
      },
    ),
  );

  propTest(
    "processSyncReplay: preserves answers array vs object representation across sync sequences",
    property(
      gen.bool(),
      gen.array(
        gen.record({
          questionId: gen.constantFrom("q1", "q2", "q3"),
          selectedOption: gen.int({ min: 0, max: 3 }),
          timeSpent: gen.int({ min: 1, max: 20 }),
        }),
        { minLength: 1, maxLength: 6 },
      ),
      async (useArray, actions) => {
        clearIdempotencyCache();
        store.reset({
          id: "att-shape",
          user_id: 9,
          status: "in_progress",
          is_completed: false,
          answers: useArray ? [] : {},
          current_section: "sec-1",
          remaining_time_seconds: 600,
        });

        for (let i = 0; i < actions.length; i++) {
          await processSyncReplay("att-shape", 9, {
            idempotencyKey: `seq-${i}`,
            answers: [
              {
                ...actions[i],
                timestamp: new Date(BASE_TIME + i * 1000).toISOString(),
              },
            ],
          });
        }

        const stored = store.attempts.get("att-shape").answers;
        expect(Array.isArray(stored)).toBe(useArray);
      },
    ),
  );
});
