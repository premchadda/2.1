import { jest, describe, test, expect } from "@jest/globals";
import { isTransientDbError } from "../shared/utils/db-errors.js";

const mockQuery = jest.fn();
const mockPool = { query: mockQuery };
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));
jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () => null,
  isRedisReady: () => false,
}));
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  applyIdentityGucs: jest.fn(),
  getReadPool: () => mockPool,
  getWritePool: () => mockPool,
}));
const { dbHelpers } =
  await import("../infrastructure/database/postgres-helpers.js");
const busy = Object.assign(new Error("Database busy. Please try again."), {
  code: "DATABASE_BUSY",
  statusCode: 503,
});
describe("backpressure and safe cold metadata", () => {
  test("wrapped pool saturation is retryable without classifying undefined columns", () => {
    expect(
      isTransientDbError(
        new Error("Attempt questions unavailable", { cause: busy }),
      ),
    ).toBe(true);
    expect(
      isTransientDbError(
        new Error("Attempt questions unavailable", {
          cause: Object.assign(new Error("Undefined column"), {
            code: "42703",
          }),
        }),
      ),
    ).toBe(false);
    const circular = new Error("other");
    circular.cause = circular;
    expect(isTransientDbError(circular)).toBe(false);
  });

  test("cold column metadata coalesces and user projection removes auth secrets", async () => {
    let resolve;
    mockQuery.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const pending = Promise.all(
      Array.from({ length: 20 }, () => dbHelpers.getSelectColumns("users")),
    );
    expect(mockQuery).toHaveBeenCalledTimes(1);
    resolve({
      rows: [
        { column_name: "id" },
        { column_name: "name" },
        { column_name: "password" },
        { column_name: "refresh_token" },
      ],
    });
    expect(await pending).toEqual(Array(20).fill('"id", "name"'));
  });

  test("findById rethrows pool saturation instead of returning nonexistent-user null", async () => {
    mockQuery.mockRejectedValueOnce(busy);
    await expect(dbHelpers.findById("users", 42)).rejects.toBe(busy);
  });

  test("cold metadata saturation is propagated rather than retried as SELECT *", async () => {
    // Separate module-level cache test below runs no external DB. The users
    // projection above was already loaded, so first check a fresh generic
    // table transient propagates rather than triggering another query.
    mockQuery.mockRejectedValueOnce(busy);
    await expect(dbHelpers.getSelectColumns("fixture_cold_tbl")).rejects.toBe(
      busy,
    );
  });
});
