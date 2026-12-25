import { afterEach, describe, expect, it, jest } from "@jest/globals";
import express from "express";

const query = jest.fn();
const getProPassPrice = jest.fn(async () => 500);
const bypass = (_req, _res, next) => next();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { pool: { query } },
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: bypass,
  admin: bypass,
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  swrCache: () => bypass,
}));
jest.unstable_mockModule("../services/core/index.js", () => ({
  analyticsService: {},
}));
jest.unstable_mockModule("../api/routes/admin-helpers.js", () => ({
  getProPassPrice,
}));

const router = (await import("../api/routes/admin-stats.js")).default;

let server;
afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = undefined;
  query.mockReset();
});

async function fetchDashboardStats() {
  const app = express();
  app.use("/api/admin", router);
  const url = await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () =>
      resolve(
        `http://127.0.0.1:${server.address().port}/api/admin/stats?range=30d`,
      ),
    );
  });
  const response = await fetch(url);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.success).toBe(true);
  return body.data;
}

describe("admin dashboard stats", () => {
  it("reports measured additions, completed-attempt duration, enrollments, and net revenue from payments ledger", async () => {
    query
      .mockResolvedValueOnce({
        rows: [{ total_users: 100, pro_users: 2, new_users: 4 }],
      })
      .mockResolvedValueOnce({ rows: [{ tests: 30, pdfs: 20 }] })
      .mockResolvedValueOnce({ rows: [{ new_tests: 7, new_pdfs: 2 }] })
      .mockResolvedValueOnce({
        rows: [{ test_attempts: 40, enrollments: 15, avg_attempt_seconds: 42 }],
      })
      .mockResolvedValueOnce({
        rows: [
          { gross_revenue: 1200, partial_refunded: 200, net_revenue: 1000 },
        ],
      });

    const data = await fetchDashboardStats();

    expect(data.trends).toEqual({ users: "+4", tests: "+7", pdfs: "+2" });
    expect(data).toMatchObject({
      users: 100,
      enrollments: 15,
      testAttempts: 40,
      avgAttemptTime: "42s",
      revenue: 1000,
      grossRevenue: 1200,
      revenueNote: expect.stringContaining("payments ledger"),
    });
    expect(data).not.toHaveProperty("degraded");
    expect(data).not.toHaveProperty("pageViews");
    expect(data).not.toHaveProperty("avgTimeOnSite");
    expect(query).toHaveBeenCalledTimes(5);
    expect(query.mock.calls[0][0].values).toHaveLength(1);
    expect(query.mock.calls[0][0].text.match(/FROM users/g)).toHaveLength(1);
    expect(query.mock.calls[0][0].text).toContain("COUNT(*) FILTER");
    expect(query.mock.calls[2][0].values).toEqual(
      query.mock.calls[0][0].values,
    );
    expect(query.mock.calls[3][0].text).toMatch(
      /AVG\(time_spent\).*is_completed = true/,
    );
    expect(query.mock.calls[4][0].text).toMatch(/FROM payments/);
  });

  it("does not invent badges or attempt time when the measured counts are empty", async () => {
    query
      .mockResolvedValueOnce({
        rows: [{ total_users: 0, pro_users: 0, new_users: 0 }],
      })
      .mockResolvedValueOnce({ rows: [{ tests: 0, pdfs: 0 }] })
      .mockResolvedValueOnce({ rows: [{ new_tests: 0, new_pdfs: 0 }] })
      .mockResolvedValueOnce({
        rows: [{ test_attempts: 0, enrollments: 0, avg_attempt_seconds: null }],
      })
      .mockResolvedValueOnce({
        rows: [{ gross_revenue: 0, partial_refunded: 0, net_revenue: 0 }],
      });

    const data = await fetchDashboardStats();

    expect(data.trends).toEqual({});
    expect(data.enrollments).toBe(0);
    expect(data.revenue).toBe(0);
    expect(data.grossRevenue).toBe(0);
    expect(data).not.toHaveProperty("degraded");
    expect(data).not.toHaveProperty("avgAttemptTime");
    expect(data).not.toHaveProperty("pageViews");
  });

  it("marks response as degraded when a query group fails", async () => {
    query
      .mockResolvedValueOnce({
        rows: [{ total_users: 10, pro_users: 1, new_users: 0 }],
      })
      .mockResolvedValueOnce({ rows: [{ tests: 5, pdfs: 3 }] })
      .mockResolvedValueOnce({ rows: [{ new_tests: 0, new_pdfs: 0 }] })
      .mockResolvedValueOnce({
        rows: [{ test_attempts: 8, enrollments: 2, avg_attempt_seconds: null }],
      })
      .mockRejectedValueOnce(new Error("payments table unavailable"));

    const data = await fetchDashboardStats();

    expect(data.degraded).toBe(true);
    expect(data.degradedGroups).toEqual(["revenue"]);
    expect(data.revenue).toBe(0);
    expect(data.users).toBe(10);
  });
});
