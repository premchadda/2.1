import { jest } from "@jest/globals";
import {
  processSyncReplay,
  resolveAnswerConflict,
  clearIdempotencyCache,
} from "../services/core/syncReplayService.js";
import {
  pool,
  dbHelpers,
} from "../infrastructure/database/postgres-helpers.js";

describe("Offline Sync Replay & Idempotent Mutation Engine", () => {
  beforeEach(() => {
    clearIdempotencyCache();
    jest.clearAllMocks();
  });

  describe("resolveAnswerConflict", () => {
    it("selects client answer when no existing server answer is present", () => {
      const clientAns = {
        selectedOption: 2,
        timestamp: "2026-09-05T12:00:00Z",
      };
      const res = resolveAnswerConflict(null, clientAns);
      expect(res.winner).toBe("client");
      expect(res.answer.selectedOption).toBe(2);
      expect(res.conflict).toBe(false);
    });

    it("selects client answer when client timestamp is newer than server", () => {
      const serverAns = {
        selectedOption: 1,
        updatedAt: "2026-09-05T11:00:00Z",
      };
      const clientAns = {
        selectedOption: 3,
        timestamp: "2026-09-05T11:30:00Z",
      };
      const res = resolveAnswerConflict(serverAns, clientAns);
      expect(res.winner).toBe("client");
      expect(res.answer.selectedOption).toBe(3);
    });

    it("selects server answer as winner when server timestamp is strictly newer and options conflict", () => {
      const serverAns = {
        selectedOption: 1,
        updatedAt: "2026-09-05T12:00:00Z",
      };
      const clientAns = {
        selectedOption: 2,
        timestamp: "2026-09-05T11:00:00Z",
      };
      const res = resolveAnswerConflict(serverAns, clientAns);
      expect(res.winner).toBe("server");
      expect(res.conflict).toBe(true);
      expect(res.answer.selectedOption).toBe(1);
    });
  });

  describe("processSyncReplay", () => {
    it("processes batch offline mutations and updates attempt state", async () => {
      const mockAttempt = {
        id: "att-101",
        userId: "user-55",
        status: "IN_PROGRESS",
        answers: {
          "q-1": { selectedOption: 0, updatedAt: "2026-09-05T10:00:00Z" },
        },
        metadata: { client: "chrome" },
        currentSectionId: "sec-1",
      };

      jest.spyOn(pool, "query").mockImplementation(async (sql) => {
        if (sql.includes("SELECT")) {
          return { rows: [mockAttempt] };
        }
        // Guarded UPDATE returns the row it actually wrote.
        return { rows: [{ id: "att-101" }] };
      });

      const payload = {
        idempotencyKey: "idem-key-abc-123",
        answers: [
          {
            questionId: "q-1",
            selectedOption: 2,
            timeSpent: 15,
            timestamp: "2026-09-05T10:30:00Z",
          },
          {
            questionId: "q-2",
            selectedOption: 1,
            timeSpent: 25,
            timestamp: "2026-09-05T10:35:00Z",
          },
        ],
        sectionChanges: [
          { sectionId: "sec-2", timestamp: "2026-09-05T10:32:00Z" },
        ],
        clientTimestamp: "2026-09-05T10:36:00Z",
      };

      const result = await processSyncReplay("att-101", "user-55", payload);
      expect(result.success).toBe(true);
      expect(result.processedCount).toBe(2);
      expect(result.conflictsCount).toBe(0);
      expect(result.syncedState.totalAnswersCount).toBe(2);
      expect(result.syncedState.currentSectionId).toBe("sec-2");
    });

    it("enforces idempotency: repeats with same key return cached payload without duplicate work", async () => {
      const mockAttempt = {
        id: "att-202",
        userId: "user-77",
        status: "IN_PROGRESS",
        answers: {},
        metadata: {},
      };

      jest.spyOn(pool, "query").mockResolvedValue({ rows: [mockAttempt] });

      const payload = {
        idempotencyKey: "idem-unique-999",
        answers: [{ questionId: "q-10", selectedOption: 3, timeSpent: 10 }],
      };

      // First call
      const firstResult = await processSyncReplay(
        "att-202",
        "user-77",
        payload,
      );
      expect(firstResult.success).toBe(true);
      expect(firstResult.alreadyProcessed).toBeUndefined();

      // Second call with same idempotency key
      const secondResult = await processSyncReplay(
        "att-202",
        "user-77",
        payload,
      );
      expect(secondResult.success).toBe(true);
      expect(secondResult.alreadyProcessed).toBe(true);
      expect(secondResult.isReplay).toBe(true);
    });

    it("rejects replay if user does not own the attempt with 403", async () => {
      const mockAttempt = {
        id: "att-303",
        userId: "user-owner",
        status: "IN_PROGRESS",
      };

      jest.spyOn(pool, "query").mockResolvedValue({ rows: [mockAttempt] });

      await expect(
        processSyncReplay("att-303", "user-intruder", { answers: [] }),
      ).rejects.toThrow("Unauthorized to replay sync onto this attempt");
    });

    it("throws 404 when attempt does not exist", async () => {
      jest.spyOn(pool, "query").mockResolvedValue({ rows: [] });
      jest.spyOn(dbHelpers, "findById").mockResolvedValue(null);

      await expect(
        processSyncReplay("att-nonexistent", "user-1", { answers: [] }),
      ).rejects.toThrow("Attempt att-nonexistent not found");
    });

    describe("closed / expired attempt guard", () => {
      const closedCases = [
        ["submitted", { status: "submitted" }],
        ["completed", { status: "completed" }],
        ["revoked", { status: "revoked" }],
        ["expired", { status: "expired" }],
        ["abandoned", { status: "abandoned" }],
        ["is_completed flag", { status: "in_progress", is_completed: true }],
      ];

      it.each(closedCases)(
        "rejects replay on a %s attempt without writing answers",
        async (_label, overrides) => {
          const mockAttempt = {
            id: "att-closed",
            userId: "user-1",
            answers: {},
            ...overrides,
          };
          const querySpy = jest
            .spyOn(pool, "query")
            .mockResolvedValue({ rows: [mockAttempt] });

          await expect(
            processSyncReplay("att-closed", "user-1", {
              answers: [{ questionId: "q-1", selectedOption: 2 }],
            }),
          ).rejects.toMatchObject({
            statusCode: 409,
            message: "Attempt is closed and cannot accept sync replay",
          });
          // Only the initial SELECT ran; no UPDATE reached the database.
          expect(querySpy).toHaveBeenCalledTimes(1);
        },
      );

      it("rejects replay when the attempt deadline has passed", async () => {
        jest.spyOn(pool, "query").mockResolvedValue({
          rows: [
            {
              id: "att-expired",
              userId: "user-1",
              status: "in_progress",
              expires_at: new Date(Date.now() - 60_000).toISOString(),
            },
          ],
        });

        await expect(
          processSyncReplay("att-expired", "user-1", { answers: [] }),
        ).rejects.toMatchObject({
          statusCode: 409,
          message: "Attempt has expired and cannot accept sync replay",
        });
      });

      it("rejects replay when no server time remains", async () => {
        jest.spyOn(pool, "query").mockResolvedValue({
          rows: [
            {
              id: "att-no-time",
              userId: "user-1",
              status: "in_progress",
              remaining_time_seconds: 0,
            },
          ],
        });

        await expect(
          processSyncReplay("att-no-time", "user-1", { answers: [] }),
        ).rejects.toMatchObject({
          statusCode: 409,
          message: "Attempt has expired and cannot accept sync replay",
        });
      });

      it("rejects when the attempt closes between the check and the write", async () => {
        // The pre-check sees an open attempt, but the guarded UPDATE matches
        // zero rows because it closed concurrently.
        jest.spyOn(pool, "query").mockImplementation(async (sql) => {
          if (sql.includes("SELECT")) {
            return {
              rows: [
                {
                  id: "att-race",
                  userId: "user-1",
                  status: "in_progress",
                  answers: {},
                },
              ],
            };
          }
          return { rows: [] };
        });

        await expect(
          processSyncReplay("att-race", "user-1", {
            answers: [{ questionId: "q-1", selectedOption: 1 }],
          }),
        ).rejects.toMatchObject({
          statusCode: 409,
          message: "Attempt is closed and cannot accept sync replay",
        });
      });
    });
  });
});
