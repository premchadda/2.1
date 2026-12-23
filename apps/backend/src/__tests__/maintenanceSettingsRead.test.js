import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { performance } from "node:perf_hooks";

const query = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
    dbHelpers: {},
  }),
);
const { getPublicSettings, invalidateSettingsCache } =
  await import("../services/SettingsService.js");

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
    query.mockRejectedValue(new Error("database unavailable"));
    await expect(getPublicSettings({ strict: true })).rejects.toThrow(
      "database unavailable",
    );
  });

  it("uses one fresh SQL read per protected request (controlled single-client 8ms RTT)", async () => {
    let tail = Promise.resolve();
    query.mockImplementation((sql) => {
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
      `Synthetic 8 concurrent strict reads: ${query.mock.calls.length} SQL statements, ${Math.round(performance.now() - start)}ms with serialized 8ms query slots\n`,
    );
    expect(query).toHaveBeenCalledTimes(8);
  });
});
