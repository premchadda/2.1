import { jest, describe, expect, it, beforeEach } from "@jest/globals";
const query = jest.fn();
const serviceQuery = jest.fn();
const registerPushToken = jest.fn();
jest.unstable_mockModule("../services/core/notificationService.js", () => ({
  notificationService: { registerPushToken },
}));
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getServicePool: () => ({ query: serviceQuery }),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => next(),
  admin: (req, res, next) => next(),
  optionalAuth: (req, res, next) => next(),
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {},
    pool: { query },
  }),
);

const { default: notificationsRouter } =
  await import("../api/routes/notifications.js");
const { updateOwnNotificationPreferences } =
  await import("../services/core/notificationPreferences.js");
const { normalizeNotificationType } =
  await import("../services/core/notificationTypes.js");

async function invoke(method, path, overrides = {}) {
  const layer = notificationsRouter.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  );
  const handler = layer.route.stack.at(-1).handle;
  let status = 200, body;
  const res = { status(code) { status = code; return this; }, json(value) { body = value; return this; } };
  await handler({ user: { id: 42 }, query: {}, params: {}, body: {}, ...overrides }, res);
  return { status, body };
}
beforeEach(() => { query.mockReset(); serviceQuery.mockReset(); registerPushToken.mockReset(); });

describe("notifications route schema compatibility", () => {
  it("mounts the notifications router after switching reads to action_url", () => {
    const route = notificationsRouter.stack.find(
      (layer) => layer.route?.path === "/",
    );
    const source =
      route?.route?.stack
        ?.map((layer) => layer.handle?.toString())
        .join("\n") || "";

    expect(source).toContain("action_url AS link_url");
    expect(source).not.toContain("created_at, link_url, metadata");
  });
});

describe("Owner-bound notification contracts", () => {
  it("keeps global unreadCount and exact filtered total on an empty read tab", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: null, _total_count: 17, _unread_count: 1105 }] });
    const result = await invoke("get", "/", { query: { readOnly: "true", limit: "500", page: "99" } });
    expect(result.body).toMatchObject({
      success: true, data: [], unreadCount: 1105,
      pagination: { page: 99, limit: 100, total: 17 },
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain("COUNT(*) FILTER (WHERE is_read = true)");
    expect(query.mock.calls[0][0]).toContain("COUNT(*) FILTER (WHERE is_read = false)");
    expect(query.mock.calls[0][0]).toContain("ORDER BY created_at DESC NULLS LAST, id DESC");
    expect(query.mock.calls[0][1]).toEqual([42, 100, 9800]);
  });

  it("rejects contradictory filters without reading data", async () => {
    expect((await invoke("get", "/", { query: { readOnly: "true", unreadOnly: "true" } })).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("counts unread rows in SQL and clears the exact complete owner inbox with one statement", async () => {
    query.mockResolvedValueOnce({ rows: [{ count: 1105 }] });
    expect((await invoke("get", "/unread-count")).body.count).toBe(1105);
    query.mockResolvedValueOnce({ rowCount: 1122 });
    expect((await invoke("delete", "/clear-all")).body.count).toBe(1122);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).toContain("WHERE user_id = $1");
    expect(query.mock.calls[1][1]).toEqual([42]);
  });

  it("preserves exact owner guards and canonical soft-delete semantics", async () => {
    query.mockResolvedValueOnce({ rowCount: 0 });
    expect((await invoke("delete", "/:id", { params: { id: "19" } })).status).toBe(404);
    expect(query.mock.calls[0][0]).toContain("user_id = $3");
    expect(query.mock.calls[0][1]).toEqual([19, null, 42]);
    query.mockResolvedValueOnce({ rows: [{ id: 19, is_read: true, read_at: "now", changed: false }] });
    expect((await invoke("put", "/:id/read", { params: { id: "19" } })).body.count).toBe(0);
    expect(query.mock.calls[1][0]).toContain("AND user_id = $3");
  });

  it("rejects an oversized audience atomically without profile lookup or partial writes", async () => {
    query.mockResolvedValueOnce({ rows: [{ total: 10_001, created: 0 }] });
    const result = await invoke("post", "/admin/broadcast", {
      body: { title: "Fixture", message: "Internal", type: "general", filter: { isPro: false } },
    });
    expect(result.status).toBe(400);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("LIMIT ($5::integer + 1)");
    expect(sql).toContain("WHERE totals.total <= $5");
    expect(sql).toContain("COALESCE(is_pro_user, false) = $6");
    expect(params).toEqual(["Fixture", "Internal", "system", JSON.stringify({ link: null, notificationType: "general" }), 10_000, false]);
  });

  it("normalizes known legacy types with subtype metadata but refuses an unknown value", async () => {
    expect(normalizeNotificationType("mock_reminder", { testId: 1 })).toEqual({
      type: "test_reminder", metadata: { testId: 1, notificationType: "mock_reminder" },
    });
    expect(normalizeNotificationType("discussion")).toEqual({ type: "system", metadata: { notificationType: "discussion" } });
    expect(normalizeNotificationType("unexpected")).toBeNull();
    expect((await invoke("post", "/admin/broadcast", {
      body: { title: "Fixture", message: "Internal", type: "unexpected" },
    })).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("preserves omitted preference flags and binds the authenticated owner, never a supplied user ID", async () => {
    serviceQuery.mockResolvedValueOnce({ rows: [{ user_id: 42, email_notifications: false, push_notifications: true }] });
    const row = await updateOwnNotificationPreferences(42, { email_notifications: false, user_id: 999 });
    expect(row.email_notifications).toBe(false);
    expect(serviceQuery.mock.calls[0][1]).toEqual([42, false, null, null, null, null]);
    expect(serviceQuery.mock.calls[0][0]).toContain("COALESCE($3, notification_preferences.push_notifications)");
    await expect(updateOwnNotificationPreferences(42, { email_notifications: "false" })).rejects.toThrow("must be a boolean");
    expect(serviceQuery).toHaveBeenCalledTimes(1);
  });
});

describe("Push registration capability", () => {
  it("returns explicit unavailable instead of acknowledging missing storage", async () => {
    registerPushToken.mockResolvedValue({ success: false, reason: "push_subscription_storage_unavailable" });
    const result = await invoke("post", "/push-token", { body: { token: "fixture-token" } });
    expect(result.status).toBe(503);
    expect(result.body).toMatchObject({ success: false, code: "PUSH_UNAVAILABLE" });
    expect(registerPushToken).toHaveBeenCalledWith(42, expect.objectContaining({ token: "fixture-token" }));
  });
  it("distinguishes saved token from actual transport availability", async () => {
    registerPushToken.mockResolvedValue({ success: true, subscription: { id: 7 }, deliveryAvailable: false });
    const result = await invoke("post", "/push-token", { body: { token: "fixture-token" } });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ success: true, data: { id: 7 }, deliveryAvailable: false });
  });
});
