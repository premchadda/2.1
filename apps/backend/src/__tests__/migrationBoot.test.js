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
