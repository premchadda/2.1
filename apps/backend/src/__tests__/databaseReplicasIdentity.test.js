import { jest } from "@jest/globals";
import {
  runWithRequestIdentity,
  getRequestIdentity,
  normalizeRequestIdentity,
  applyIdentityGucs,
  patchPoolQuery,
  patchPoolConnect,
} from "../../config/database-replicas.js";

const makeClient = (impl) => ({
  query: jest.fn(impl ?? (async () => ({ rows: [{ ok: true }] }))),
  release: jest.fn(),
});

const makePool = (withConnect = false) => {
  const rawConnect = jest.fn();
  const pool = {
    query: jest.fn(async () => ({ rows: [{ ok: true }] })),
    connect: rawConnect,
    waitingCount: 0,
  };
  patchPoolQuery(pool);
  if (withConnect) patchPoolConnect(pool);
  return { pool, rawConnect };
};

describe("database-replicas identity & RTT safety", () => {
  const origKey = process.env.DB_ENCRYPTION_KEY;

  afterEach(() => {
    if (origKey !== undefined) process.env.DB_ENCRYPTION_KEY = origKey;
    else delete process.env.DB_ENCRYPTION_KEY;
  });

  test("no-identity passthrough skips pool.connect and transactions", async () => {
    delete process.env.DB_ENCRYPTION_KEY;
    const { pool, rawConnect } = makePool(true);
    const res = await pool.query("SELECT 1 AS n", []);
    expect(res).toEqual({ rows: [{ ok: true }] });
    expect(rawConnect).not.toHaveBeenCalled();
  });

  test("callback-style queries apply identity before SQL and report result through callback", async () => {
    const { pool, rawConnect } = makePool(true);
    const client = makeClient();
    const query = client.query;
    rawConnect.mockResolvedValue(client);
    await runWithRequestIdentity(
      { userId: 5, isAdmin: false },
      () =>
        new Promise((resolve, reject) => {
          pool.query("SELECT 1", (error, result) => {
            if (error) reject(error);
            else resolve(result);
          });
        }),
    );
    expect(rawConnect).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      expect.stringContaining("set_config('app.current_user_id'"),
      "SELECT 1",
      "COMMIT",
    ]);
  });

  test("failed COMMIT evicts the uncertain transaction client", async () => {
    const { pool, rawConnect } = makePool(false);
    const error = new Error("connection lost at COMMIT");
    const client = makeClient(async (sql) => {
      if (sql === "COMMIT") throw error;
      return { rows: [] };
    });
    rawConnect.mockResolvedValue(client);
    await expect(
      runWithRequestIdentity({ userId: 5 }, () => pool.query("SELECT 1")),
    ).rejects.toBe(error);
    expect(client.release).toHaveBeenCalledWith(error);
  });

  test("single-query identity executes BEGIN -> transaction-local set_config -> query -> COMMIT", async () => {
    delete process.env.DB_ENCRYPTION_KEY;
    const { pool, rawConnect } = makePool(false);
    const client = makeClient();
    rawConnect.mockResolvedValue(client);

    const res = await runWithRequestIdentity(
      { userId: 42, isAdmin: true },
      () => pool.query("SELECT * FROM users WHERE id = $1", [42]),
    );

    expect(res).toEqual({ rows: [{ ok: true }] });
    expect(client.query).toHaveBeenCalledTimes(4);
    expect(client.query.mock.calls[0]).toEqual(["BEGIN"]);

    const [gucSql, gucParams] = client.query.mock.calls[1];
    expect(gucSql).toContain("set_config('app.current_user_id', $1, true)");
    expect(gucSql).toContain("set_config('app.is_admin', $2, true)");
    expect(gucSql).toContain("set_config('app.pgcrypto_key', $3, true)");
    expect(gucSql).not.toContain("false");
    expect(gucParams).toEqual(["42", "true", ""]);

    expect(client.query.mock.calls[2]).toEqual([
      "SELECT * FROM users WHERE id = $1",
      [42],
    ]);
    expect(client.query.mock.calls[3]).toEqual(["COMMIT"]);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith();
  });

  test("query error triggers ROLLBACK, skips COMMIT, releases cleanly, and rethrows", async () => {
    delete process.env.DB_ENCRYPTION_KEY;
    const { pool, rawConnect } = makePool(false);
    const boom = new Error("query failed");
    const client = makeClient(async (sql) => {
      if (sql === "SELECT boom") throw boom;
      return { rows: [] };
    });
    rawConnect.mockResolvedValue(client);

    await expect(
      runWithRequestIdentity({ userId: 7, isAdmin: false }, () =>
        pool.query("SELECT boom"),
      ),
    ).rejects.toBe(boom);

    const sqls = client.query.mock.calls.map(([s]) => s);
    expect(sqls[0]).toBe("BEGIN");
    expect(sqls[1]).toContain("app.current_user_id");
    expect(sqls[2]).toBe("SELECT boom");
    expect(sqls[3]).toBe("ROLLBACK");
    expect(sqls).not.toContain("COMMIT");
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith();
  });

  test("failed ROLLBACK evicts poisoned client via release(err) without masking query error", async () => {
    delete process.env.DB_ENCRYPTION_KEY;
    const { pool, rawConnect } = makePool(false);
    const queryErr = new Error("original query error");
    const rollbackErr = new Error("connection terminated");
    const client = makeClient(async (sql) => {
      if (sql === "SELECT boom") throw queryErr;
      if (sql === "ROLLBACK") throw rollbackErr;
      return { rows: [] };
    });
    rawConnect.mockResolvedValue(client);

    await expect(
      runWithRequestIdentity({ userId: 7, isAdmin: false }, () =>
        pool.query("SELECT boom"),
      ),
    ).rejects.toBe(queryErr);

    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith(rollbackErr);
  });

  test("no duplicate applyIdentityGucs call on dual-patched runtime pool", async () => {
    delete process.env.DB_ENCRYPTION_KEY;
    const { pool, rawConnect } = makePool(true);
    const client = makeClient();
    const rawQuery = client.query;
    rawConnect.mockResolvedValue(client);

    await runWithRequestIdentity({ userId: 11, isAdmin: false }, () =>
      pool.query("SELECT 1", []),
    );

    const calls = rawQuery.mock.calls;
    expect(calls).toHaveLength(4);
    const gucCalls = calls.filter(([sql]) =>
      String(sql).includes("set_config"),
    );
    expect(gucCalls).toHaveLength(1);
    expect(gucCalls[0][1]).toEqual(["11", "false", ""]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test("wrapClientForIdentity preserves original error when ROLLBACK also fails", async () => {
    delete process.env.DB_ENCRYPTION_KEY;
    const { pool, rawConnect } = makePool(true);
    const gucErr = new Error("guc failure");
    const rollbackErr = new Error("socket closed");
    const client = makeClient(async (sql) => {
      if (String(sql).includes("set_config")) throw gucErr;
      if (sql === "ROLLBACK") throw rollbackErr;
      return { rows: [] };
    });
    const rawQuery = client.query;
    rawConnect.mockResolvedValue(client);

    await expect(
      runWithRequestIdentity({ userId: 9, isAdmin: false }, () =>
        pool.query("SELECT secret"),
      ),
    ).rejects.toBe(gucErr);

    expect(rawQuery.mock.calls.map(([s]) => s)).toContain("ROLLBACK");
    expect(rawQuery.mock.calls.map(([s]) => s)).not.toContain("SELECT secret");
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test.each([0, -5, 1.5, NaN, "abc", "12xyz", "", null, undefined])(
    "fail-closed invalid userId (%p) yields null identity and no GUC transaction",
    async (badId) => {
      delete process.env.DB_ENCRYPTION_KEY;
      expect(
        normalizeRequestIdentity({ userId: badId, isAdmin: true }),
      ).toBeNull();
      const { pool, rawConnect } = makePool(true);
      await runWithRequestIdentity(
        { userId: badId, isAdmin: true },
        async () => {
          expect(getRequestIdentity()).toBeNull();
          await pool.query("SELECT 1");
        },
      );
      expect(rawConnect).not.toHaveBeenCalled();
    },
  );

  test("DB_ENCRYPTION_KEY with quotes/semicolons stays parameterized in set_config(..., true)", async () => {
    const trickyKey = "sec'ret; DROP TABLE users;--";
    process.env.DB_ENCRYPTION_KEY = trickyKey;
    const client = makeClient();

    await runWithRequestIdentity({ userId: 3, isAdmin: false }, () =>
      applyIdentityGucs(client),
    );
    expect(client.query).toHaveBeenCalledTimes(1);
    const [sqlWithId, paramsWithId] = client.query.mock.calls[0];
    expect(sqlWithId).not.toContain(trickyKey);
    expect(sqlWithId).toContain("set_config('app.pgcrypto_key', $3, true)");
    expect(paramsWithId).toEqual(["3", "false", trickyKey]);

    const anonClient = makeClient();
    await expect(applyIdentityGucs(anonClient)).resolves.toBe(false);
    const [anonSql, anonParams] = anonClient.query.mock.calls[0];
    expect(anonSql).toBe("SELECT set_config('app.pgcrypto_key', $1, true)");
    expect(anonSql).not.toContain(trickyKey);
    expect(anonParams).toEqual([trickyKey]);
  });
});
