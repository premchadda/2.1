import { jest } from "@jest/globals";

/**
 * Runtime pool URL selection (staged RLS enforcement).
 * DATABASE_APP_URL (least-privilege trstprep_app, see migration 147) takes
 * precedence for runtime pools; unset keeps today's owner connection.
 * Run with: npm test -- database-urls
 */

const ENV_KEYS = [
  "DATABASE_URL",
  "DATABASE_READ_URL",
  "DATABASE_APP_URL",
  "DATABASE_APP_READ_URL",
  "NODE_ENV",
  "REQUIRE_RLS_APP_ROLE",
];

const loadPoolsWithEnv = async (env) => {
  jest.resetModules();
  const saved = {};
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    process.env[k] = env[k] !== undefined ? env[k] : "";
  }
  try {
    return await import("../../config/database-replicas.js");
  } finally {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
};

const OWNER = "postgresql://owner:YOUR_PASSWORD@localhost:5432/trstprep";
const APP = "postgresql://trstprep_app:YOUR_PASSWORD@localhost:5432/trstprep";
const REPLICA = "postgresql://owner:YOUR_PASSWORD@replica:5432/trstprep";

describe("database pool URL selection", () => {
  test("owner-only: both pools use DATABASE_URL (same instance)", async () => {
    const mod = await loadPoolsWithEnv({ DATABASE_URL: OWNER });
    expect(mod.getWritePool().options.connectionString).toBe(OWNER);
    expect(mod.getReadPool()).toBe(mod.getWritePool());
  });

  test("DATABASE_APP_URL: runtime pools use the restricted role", async () => {
    const mod = await loadPoolsWithEnv({
      DATABASE_URL: OWNER,
      DATABASE_APP_URL: APP,
    });
    expect(mod.getWritePool().options.connectionString).toBe(APP);
    expect(mod.getReadPool().options.connectionString).toBe(APP);
  });

  test("explicit replica wins for reads; writes use the app role", async () => {
    const mod = await loadPoolsWithEnv({
      DATABASE_URL: OWNER,
      DATABASE_APP_URL: APP,
      DATABASE_READ_URL: REPLICA,
    });
    expect(mod.getWritePool().options.connectionString).toBe(APP);
    expect(mod.getReadPool().options.connectionString).toBe(REPLICA);
  });
});

describe("RLS posture at startup (production)", () => {
  const captureConsole = () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    return {
      warn,
      log,
      lines: (spy) => spy.mock.calls.map((c) => c.join(" ")).join("\n"),
      restore: () => {
        warn.mockRestore();
        log.mockRestore();
      },
    };
  };

  test("owner fallback warns loudly but still boots by default", async () => {
    const con = captureConsole();
    try {
      const mod = await loadPoolsWithEnv({
        DATABASE_URL: OWNER,
        NODE_ENV: "production",
      });
      expect(mod.getWritePool().options.connectionString).toBe(OWNER);
      expect(con.lines(con.warn)).toContain("rls_app_role_missing");
    } finally {
      con.restore();
    }
  });

  test("REQUIRE_RLS_APP_ROLE=true fails closed when DATABASE_APP_URL is missing", async () => {
    const con = captureConsole();
    try {
      await expect(
        loadPoolsWithEnv({
          DATABASE_URL: OWNER,
          NODE_ENV: "production",
          REQUIRE_RLS_APP_ROLE: "true",
        }),
      ).rejects.toThrow(/DATABASE_APP_URL is required/i);
    } finally {
      con.restore();
    }
  });

  test("role check warns (no throw) when the runtime role can bypass RLS", async () => {
    const con = captureConsole();
    try {
      const mod = await loadPoolsWithEnv({
        DATABASE_URL: OWNER,
        DATABASE_APP_URL: APP,
        NODE_ENV: "production",
      });
      jest.spyOn(mod.getWritePool(), "query").mockResolvedValue({
        rows: [
          { current_user: "postgres", bypassrls: true, restricted: false },
        ],
      });
      const reports = await mod.verifyRuntimeDatabaseRoles();
      expect(reports[0]).toMatchObject({
        event: "rls_runtime_role_check",
        currentUser: "postgres",
        bypassrls: true,
        appRoleConfigured: true,
        rlsRestricts: false,
      });
      expect(con.lines(con.warn)).toContain("rls_runtime_role_check");
    } finally {
      con.restore();
    }
  });

  test("role check logs success for the restricted app role", async () => {
    const con = captureConsole();
    try {
      const mod = await loadPoolsWithEnv({
        DATABASE_URL: OWNER,
        DATABASE_APP_URL: APP,
        NODE_ENV: "production",
      });
      jest.spyOn(mod.getWritePool(), "query").mockResolvedValue({
        rows: [
          { current_user: "trstprep_app", bypassrls: false, restricted: true },
        ],
      });
      const reports = await mod.verifyRuntimeDatabaseRoles();
      expect(reports[0]).toMatchObject({ rlsRestricts: true });
      expect(con.lines(con.log)).toContain("rls_runtime_role_check");
    } finally {
      con.restore();
    }
  });

  test("strict mode denies startup when any configured runtime pool cannot verify its role", async () => {
    const con = captureConsole();
    try {
      const mod = await loadPoolsWithEnv({
        DATABASE_URL: OWNER,
        DATABASE_APP_URL: APP,
        DATABASE_APP_READ_URL:
          "postgresql://trstprep_app:YOUR_PASSWORD@replica:5432/trstprep",
        NODE_ENV: "production",
        REQUIRE_RLS_APP_ROLE: "true",
      });
      expect(mod.getReadPool()).not.toBe(mod.getWritePool());
      jest.spyOn(mod.getWritePool(), "query").mockResolvedValue({
        rows: [
          { current_user: "trstprep_app", bypassrls: false, restricted: true },
        ],
      });
      jest
        .spyOn(mod.getReadPool(), "query")
        .mockRejectedValue(new Error("fixture connection failure"));
      await expect(mod.verifyRuntimeDatabaseRoles()).rejects.toMatchObject({
        code: "RLS_NOT_ENFORCED",
        message: "Could not verify restricted runtime database role",
      });
    } finally {
      con.restore();
    }
  });

  test("warn-only mode preserves the role-check failure report", async () => {
    const con = captureConsole();
    try {
      const mod = await loadPoolsWithEnv({
        DATABASE_URL: OWNER,
        DATABASE_APP_URL: APP,
        NODE_ENV: "production",
      });
      jest
        .spyOn(mod.getWritePool(), "query")
        .mockRejectedValue(new Error("fixture connection failure"));
      await expect(mod.verifyRuntimeDatabaseRoles()).resolves.toMatchObject([
        {
          event: "rls_runtime_role_check_failed",
          error: "fixture connection failure",
        },
      ]);
    } finally {
      con.restore();
    }
  });

  test("REQUIRE_RLS_APP_ROLE=true hard-fails when the role is not restricted", async () => {
    const con = captureConsole();
    try {
      const mod = await loadPoolsWithEnv({
        DATABASE_URL: OWNER,
        DATABASE_APP_URL: APP,
        NODE_ENV: "production",
        REQUIRE_RLS_APP_ROLE: "true",
      });
      jest.spyOn(mod.getWritePool(), "query").mockResolvedValue({
        rows: [
          { current_user: "postgres", bypassrls: true, restricted: false },
        ],
      });
      await expect(mod.verifyRuntimeDatabaseRoles()).rejects.toMatchObject({
        code: "RLS_NOT_ENFORCED",
      });
    } finally {
      con.restore();
    }
  });
});
