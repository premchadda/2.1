import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { performance } from "node:perf_hooks";

const query = jest.fn();
const serviceQuery = jest.fn();
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getServicePool: () => ({ query: (...args) => serviceQuery(...args) }),
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
    dbHelpers: {},
  }),
);
const {
  getPublicSettings,
  invalidateSettingsCache,
  saveSettings,
  syncComingSoonConfigToSiteConfig,
} = await import("../services/SettingsService.js");
const { readMaintenanceState } =
  await import("../services/maintenanceStateCache.js");

let site;
let legacy;
const rowsFor = (sql) => {
  if (
    sql.includes("site_config_updated_at") &&
    sql.includes("coming_updated_at")
  ) {
    return {
      rows: [
        {
          site_config: site?.site_config ?? null,
          site_config_updated_at: site?.updated_at ?? null,
          coming_value: legacy?.value ?? null,
          coming_updated_at: legacy?.updated_at ?? null,
        },
      ],
    };
  }
  if (sql.includes("WHERE key = 'coming_soon_config'")) {
    return { rows: legacy ? [legacy] : [] };
  }
  if (sql.includes("SELECT updated_at")) {
    return { rows: site ? [{ updated_at: site.updated_at }] : [] };
  }
  if (sql.includes("SELECT site_config")) {
    return { rows: site ? [{ site_config: site.site_config }] : [] };
  }
  throw new Error("Unexpected SQL");
};
beforeEach(() => {
  invalidateSettingsCache();
  site = {
    site_config: {
      maintenance: {
        enabled: false,
        message: "Site message",
        allowAdminAccess: true,
      },
      contactEmail: "help@example.test",
      comingSoon: { videos: { enabled: false } },
    },
    updated_at: "2026-12-01T00:00:00Z",
  };
  legacy = {
    value: {
      siteConfig: {
        maintenanceMode: true,
        maintenanceMessage: "Legacy message",
        maintenanceEndTime: "2026-12-25",
        estimatedDowntime: "20 minutes",
        allowAdminAccess: false,
      },
      pages: [{ key: "videos", comingSoon: true, title: "Video flag" }],
    },
    updated_at: "2026-12-02T00:00:00Z",
  };
  query.mockReset().mockImplementation(async (sql) => rowsFor(sql));
  serviceQuery.mockReset().mockImplementation(async (sql) => rowsFor(sql));
});

describe("strict maintenance settings reads", () => {
  it("merges latest legacy and site configuration including coming-soon flags", async () => {
    expect(await getPublicSettings({ strict: true })).toMatchObject({
      contactEmail: "help@example.test",
      maintenance: {
        enabled: true,
        message: "Legacy message",
        endTime: "2026-12-25",
        allowAdminAccess: false,
        estimatedDowntime: "20 minutes",
      },
      comingSoon: { videos: { enabled: true, title: "Video flag" } },
    });
    expect(serviceQuery).toHaveBeenCalledTimes(1);
    expect(query).not.toHaveBeenCalled();
  });

  it("prefers a newer site configuration and observes updates on every strict call", async () => {
    await getPublicSettings({ strict: true });
    site = {
      site_config: {
        maintenance: {
          enabled: "false",
          allow_admin_access: "false",
          message: "New main",
        },
        comingSoon: { videos: { enabled: false } },
      },
      updated_at: "2026-12-03T00:00:00Z",
    };
    expect(await getPublicSettings({ strict: true })).toMatchObject({
      maintenance: {
        enabled: false,
        allowAdminAccess: false,
        message: "New main",
      },
      comingSoon: { videos: { enabled: false } },
    });
  });

  it("preserves legacy-only fallback and no-config defaults", async () => {
    site = null;
    expect(await getPublicSettings({ strict: true })).toMatchObject({
      maintenance: { enabled: true },
    });
    legacy = null;
    expect(await getPublicSettings({ strict: true })).toMatchObject({
      maintenance: { enabled: false, allowAdminAccess: true },
    });
  });

  it("preserves default site behavior for malformed scalar config", async () => {
    site = { site_config: "malformed", updated_at: "2026-12-04T00:00:00Z" };
    legacy = null;
    expect(await getPublicSettings({ strict: true })).toMatchObject({
      contactEmail: null,
      maintenance: { enabled: false, allowAdminAccess: true },
    });
  });

  it("fails closed on strict settings lookup failure even after a successful read", async () => {
    await getPublicSettings({ strict: true });
    serviceQuery.mockRejectedValue(new Error("database unavailable"));
    await expect(getPublicSettings({ strict: true })).rejects.toThrow(
      "database unavailable",
    );
  });

  it("invalidates the gate cache after a real saveSettings write", async () => {
    expect((await readMaintenanceState(getPublicSettings)).enabled).toBe(true);
    query.mockImplementation(async (sql, params) => {
      if (sql.includes("UPDATE app_settings")) {
        site = {
          site_config: JSON.parse(params[0]),
          updated_at: "2026-12-03T00:00:00Z",
        };
        return { rows: [{ id: 1 }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO app_settings (key, value, updated_at)")) {
        legacy = {
          value: JSON.parse(params[1]),
          updated_at: "2026-12-03T00:00:00Z",
        };
        return { rows: [], rowCount: 1 };
      }
      return rowsFor(sql);
    });
    await saveSettings({ maintenance: { enabled: false } });
    expect((await readMaintenanceState(getPublicSettings)).enabled).toBe(false);
  });

  it("invalidates the gate cache when coming-soon is saved even if mirror sync fails", async () => {
    expect((await readMaintenanceState(getPublicSettings)).enabled).toBe(true);
    // Simulate the already committed direct coming_soon_config write.
    legacy.value.siteConfig.maintenanceMode = false;
    legacy.updated_at = "2026-12-04T00:00:00Z";
    query.mockImplementation(async (sql) => {
      if (sql.includes("UPDATE app_settings"))
        throw new Error("Mirror unavailable");
      return rowsFor(sql);
    });
    await syncComingSoonConfigToSiteConfig();
    expect((await readMaintenanceState(getPublicSettings)).enabled).toBe(false);
  });

  it("fails closed when an app-role configuration has no separate service connection", async () => {
    const previousApp = process.env.DATABASE_APP_URL;
    const previousOwner = process.env.DATABASE_URL;
    process.env.DATABASE_APP_URL = "postgresql://app/fixture";
    delete process.env.DATABASE_URL;
    try {
      await expect(getPublicSettings({ strict: true })).rejects.toThrow(
        "distinct service database connection",
      );
      expect(serviceQuery).not.toHaveBeenCalled();
    } finally {
      if (previousApp === undefined) delete process.env.DATABASE_APP_URL;
      else process.env.DATABASE_APP_URL = previousApp;
      if (previousOwner === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousOwner;
    }
  });

  it("fails closed if trusted global settings are not visible with app-role enforcement", async () => {
    const previousApp = process.env.DATABASE_APP_URL;
    const previousOwner = process.env.DATABASE_URL;
    process.env.DATABASE_APP_URL = "postgresql://app/fixture";
    process.env.DATABASE_URL = "postgresql://owner/fixture";
    site = null;
    legacy = null;
    try {
      await expect(getPublicSettings({ strict: true })).rejects.toThrow(
        "Strict settings are unavailable",
      );
    } finally {
      if (previousApp === undefined) delete process.env.DATABASE_APP_URL;
      else process.env.DATABASE_APP_URL = previousApp;
      if (previousOwner === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousOwner;
    }
  });

  it("ignores undecryptable secret fields when reading strict maintenance state", async () => {
    site = {
      site_config: {
        maintenance: {
          enabled: false,
          message: "Site message",
          allowAdminAccess: true,
        },
        email: { smtpPassword: "settings:v1:invalid-ciphertext" },
        smtpPassword: "settings:v1:invalid-ciphertext",
      },
      updated_at: "2026-12-03T00:00:00Z",
    };
    legacy = null;
    const pub = await getPublicSettings({ strict: true });
    expect(pub.maintenance).toMatchObject({
      enabled: false,
      message: "Site message",
      allowAdminAccess: true,
    });
    expect(pub).not.toHaveProperty("smtpPassword");
    expect(pub).not.toHaveProperty("email");
  });

  it("uses one fresh SQL read per protected request (controlled single-client 8ms RTT)", async () => {
    let tail = Promise.resolve();
    serviceQuery.mockImplementation((sql) => {
      const operation = tail.then(async () => {
        await new Promise((resolve) => setTimeout(resolve, 8));
        return rowsFor(sql);
      });
      tail = operation.catch(() => {});
      return operation;
    });
    const start = performance.now();
    await Promise.all(
      Array.from({ length: 8 }, () => getPublicSettings({ strict: true })),
    );
    process.stdout.write(
      `Synthetic 8 concurrent strict reads: ${serviceQuery.mock.calls.length} SQL statements, ${Math.round(performance.now() - start)}ms with serialized 8ms query slots\n`,
    );
    expect(serviceQuery).toHaveBeenCalledTimes(8);
    expect(query).not.toHaveBeenCalled();
  });
});
