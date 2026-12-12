import { afterEach, describe, expect, it, jest } from "@jest/globals";
import {
  createMigrationPool,
  getWritePool,
} from "../../config/database-replicas.js";
import { runMigrations } from "../infrastructure/database/migrationRunner.js";

describe("boot migrations", () => {
  const timeoutKey = "PG_MIGRATION_STATEMENT_TIMEOUT_MS";
  const urlKey = "PG_MIGRATION_DATABASE_URL";
  const original = {
    [timeoutKey]: process.env[timeoutKey],
    [urlKey]: process.env[urlKey],
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.useRealTimers();
  });

  it("uses a short-lived owner pool with independent timeouts", async () => {
    const runtime = getWritePool();
    const runtimeTimeout = runtime.options.query_timeout;
    process.env[urlKey] = "postgresql://migration_user@localhost/trstprep_test";
    delete process.env[timeoutKey];
    const migrations = createMigrationPool();
    try {
      expect(migrations).not.toBe(runtime);
      expect(migrations.options).toMatchObject({
        connectionString: process.env[urlKey],
        max: 2,
        statement_timeout: 180000,
        query_timeout: 210000,
      });
      expect(runtime.options.query_timeout).toBe(runtimeTimeout);
    } finally {
      await migrations.end();
    }
  });

  it("bounds migration settings and keeps the client deadline above the server deadline", async () => {
    process.env[urlKey] = "postgresql://migration_user@localhost/trstprep_test";
    process.env[timeoutKey] = "1000000";
    const migrations = createMigrationPool();
    try {
      expect(migrations.options.statement_timeout).toBe(600000);
      expect(migrations.options.query_timeout).toBe(630000);
    } finally {
      await migrations.end();
    }
  });

  it("never executes migration SQL if another instance holds the advisory lock", async () => {
    jest.useFakeTimers();
    const client = {
      query: jest
        .fn()
        .mockResolvedValue({ rows: [{ pg_try_advisory_lock: false }] }),
      release: jest.fn(),
    };
    const pool = { connect: jest.fn().mockResolvedValue(client) };
    const assertion = expect(runMigrations(pool)).rejects.toThrow(
      "Refusing to run migrations concurrently",
    );
    await jest.advanceTimersByTimeAsync(10000);
    await assertion;
    expect(client.query).toHaveBeenCalledTimes(10);
    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe("production database readiness", () => {
  afterEach(() => jest.useRealTimers());

  it("returns quickly on a blocked checkout without stacking probes", async () => {
    const { createDatabaseReadiness } =
      await import("../infrastructure/database/readiness.js");
    jest.useFakeTimers();
    let finish;
    const testQuery = jest.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const read = createDatabaseReadiness(testQuery, {
      deadlineMs: 100,
      successTtlMs: 1000,
    });
    const first = read();
    const second = read();
    await jest.advanceTimersByTimeAsync(100);
    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(false);
    const third = read();
    await jest.advanceTimersByTimeAsync(100);
    await expect(third).resolves.toBe(false);
    expect(testQuery).toHaveBeenCalledTimes(1);
    finish();
    await Promise.resolve();
    await expect(read()).resolves.toBe(true);
    expect(testQuery).toHaveBeenCalledTimes(1);
  });

  it("caches only a brief healthy reading and retries degraded probes", async () => {
    const { createDatabaseReadiness } =
      await import("../infrastructure/database/readiness.js");
    let clock = 0;
    const probe = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("DB unavailable"))
      .mockResolvedValueOnce(null);
    const read = createDatabaseReadiness(probe, {
      now: () => clock,
      successTtlMs: 1000,
    });
    await expect(read()).resolves.toBe(true);
    await expect(read()).resolves.toBe(true);
    expect(probe).toHaveBeenCalledTimes(1);
    clock = 1000;
    await expect(read()).resolves.toBe(false);
    await expect(read()).resolves.toBe(true);
    expect(probe).toHaveBeenCalledTimes(3);
  });
});
