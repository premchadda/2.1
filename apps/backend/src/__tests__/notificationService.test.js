import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockInsertOne = jest.fn();
const mockFindById = jest.fn();
const mockPoolQuery = jest.fn();
const mockServiceQuery = jest.fn();
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getServicePool: () => ({ query: (...args) => mockServiceQuery(...args) }),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      insertOne: (...args) => mockInsertOne(...args),
      findById: (...args) => mockFindById(...args),
      pool: { query: (...args) => mockPoolQuery(...args) },
    },
    pool: { query: (...args) => mockPoolQuery(...args) },
  }),
);

const mockSendNotificationEmail = jest.fn();
jest.unstable_mockModule("../services/EmailService.js", () => ({
  default: {
    sendNotificationEmail: (...args) => mockSendNotificationEmail(...args),
  },
}));

const mockIsNotificationEnabled = jest.fn();
const mockGetFullSettings = jest.fn();
jest.unstable_mockModule("../services/SettingsService.js", () => ({
  isNotificationEnabled: (...args) => mockIsNotificationEnabled(...args),
  getFullSettings: (...args) => mockGetFullSettings(...args),
}));

const { notificationService } =
  await import("../services/core/notificationService.js");

describe("NotificationService", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockServiceQuery.mockResolvedValue({ rows: [] });
    mockIsNotificationEnabled.mockResolvedValue(true);
    mockGetFullSettings.mockResolvedValue({
      notifications: { notificationFrequency: "instant" },
    });
    mockSendNotificationEmail.mockResolvedValue({
      success: true,
      messageId: "msg-101",
    });
  });

  describe("createInAppNotification", () => {
    it("returns null when mandatory fields are missing", async () => {
      expect(
        await notificationService.createInAppNotification(null, {
          title: "T",
          message: "M",
        }),
      ).toBeNull();
      expect(
        await notificationService.createInAppNotification(1, {
          title: "",
          message: "M",
        }),
      ).toBeNull();
      expect(
        await notificationService.createInAppNotification(1, {
          title: "T",
          message: "",
        }),
      ).toBeNull();
    });

    it("creates in-app notification with canonical actionUrl and metadata", async () => {
      mockInsertOne.mockResolvedValueOnce({
        id: 55,
        userId: 1,
        title: "Score Ready",
        message: "Your mock test has been evaluated",
        actionUrl: "/results/123",
      });

      const res = await notificationService.createInAppNotification(1, {
        title: "Score Ready",
        message: "Your mock test has been evaluated",
        actionUrl: "/results/123",
        type: "result",
      });

      expect(res.id).toBe(55);
      expect(mockInsertOne).toHaveBeenCalledWith(
        "notifications",
        expect.objectContaining({
          userId: 1,
          channel: "in_app",
          isRead: false,
          actionUrl: "/results/123",
          type: "result_declared",
          metadata: expect.objectContaining({ notificationType: "result" }),
        }),
      );
    });
  });

  describe("sendEmailNotification & sendPushNotification", () => {
    it("returns missing_recipient_or_content when user email is not present", async () => {
      const res = await notificationService.sendEmailNotification(
        { id: 1, email: null },
        { title: "Hello", message: "World" },
      );
      expect(res.success).toBe(false);
      expect(res.reason).toBe("missing_recipient_or_content");
    });

    it("delegates to EmailService when email is present", async () => {
      const res = await notificationService.sendEmailNotification(
        { id: 1, email: "student@example.com" },
        { title: "Update", message: "New quiz live", actionUrl: "/quizzes" },
      );
      expect(res.success).toBe(true);
      expect(mockSendNotificationEmail).toHaveBeenCalledWith(
        "student@example.com",
        "Update",
        "New quiz live",
        "/quizzes",
      );
    });

    it("does not falsely acknowledge an unconfigured push transport", async () => {
      const res = await notificationService.sendPushNotification(
        { id: 42 },
        { title: "Live Contest", message: "Starts in 10 mins" },
      );
      expect(res).toEqual({ success: false, skipped: true, channel: "push", reason: "push_transport_unconfigured" });
    });
  });

  describe("dispatchNotification", () => {
    it("returns user_not_found when user does not exist", async () => {
      mockFindById.mockResolvedValueOnce(null);
      const res = await notificationService.dispatchNotification(999, {
        title: "Alert",
        message: "Notice",
      });
      expect(res.success).toBe(false);
      expect(res.reason).toBe("user_not_found");
    });

    it("skips soft-deleted users instead of creating or sending a notification", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 9,
        email: "deleted@test.com",
        is_deleted: true,
      });

      const res = await notificationService.dispatchNotification(9, {
        title: "Practice reminder",
        message: "Come back",
      });

      expect(res).toEqual({ success: false, reason: "user_unavailable" });
      expect(mockInsertOne).not.toHaveBeenCalled();
      expect(mockSendNotificationEmail).not.toHaveBeenCalled();
    });

    it("dispatches in-app, email, and push for critical notifications", async () => {
      const user = { id: 7, email: "pro@test.com", name: "ProUser" };
      mockFindById.mockResolvedValueOnce(user);
      mockInsertOne.mockResolvedValueOnce({ id: 101 });

      const res = await notificationService.dispatchNotification(7, {
        title: "Payment Successful",
        message: "Pro Pass Activated",
        type: "payment",
      });

      expect(res.inApp).toBeDefined();
      expect(res.email.success).toBe(true);
      expect(res.push).toMatchObject({ success: false, reason: "push_transport_unconfigured" });
    });

    it("respects persisted external channel opt-outs while preserving in-app delivery", async () => {
      mockFindById.mockResolvedValueOnce({ id: 7, email: "fixture@example.invalid" });
      mockServiceQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, email_notifications: false, push_notifications: false }] });
      mockInsertOne.mockResolvedValueOnce({ id: 101 });
      const result = await notificationService.dispatchNotification(7, {
        title: "Fixture", message: "Internal", type: "mock_reminder",
      });
      expect(result.inApp.id).toBe(101);
      expect(result.email.success).toBe(false);
      expect(result.push.success).toBe(false);
      expect(mockSendNotificationEmail).not.toHaveBeenCalled();
      expect(mockServiceQuery.mock.calls[0][1]).toEqual([7]);
      expect(mockInsertOne).toHaveBeenCalledWith("notifications", expect.objectContaining({
        userId: 7, type: "test_reminder", metadata: expect.objectContaining({ notificationType: "mock_reminder" }),
      }));
    });

    it("skips email when admin setting is disabled for notification type", async () => {
      const user = { id: 7, email: "pro@test.com", name: "ProUser" };
      mockFindById.mockResolvedValueOnce(user);
      mockInsertOne.mockResolvedValueOnce({ id: 102 });
      mockIsNotificationEnabled.mockImplementation(async (key) => {
        if (key === "emailOnPayment") return false;
        return true;
      });

      const res = await notificationService.dispatchNotification(7, {
        title: "Payment Confirmed",
        message: "Invoice attached",
        type: "payment",
      });

      expect(res.inApp).toBeDefined();
      expect(res.email.skipped).toBe(true);
      expect(res.email.reason).toBe("disabled_by_settings");
    });
  });

  describe("handleNotificationJob", () => {
    it("handles test-result-ready event and builds canonical test result URL", async () => {
      const user = { id: 10, email: "tester@test.com" };
      mockFindById.mockResolvedValueOnce(user);
      mockInsertOne.mockResolvedValueOnce({ id: 301 });

      const result = await notificationService.handleNotificationJob(
        "notifications.test-result-ready",
        {
          userId: 10,
          testId: 45,
          attemptId: 102,
          seriesSlug: "rrb-ntpc-2026",
          testTitle: "RRB NTPC Mock 3",
        },
      );

      expect(result.inApp).toBeDefined();
      const insertCall = mockInsertOne.mock.calls[0][1];
      expect(insertCall.actionUrl).toBe(
        "/rrb-ntpc-2026/tests/45/result?attemptId=102",
      );
    });

    it("returns skipped for unrecognized job types", async () => {
      const result = await notificationService.handleNotificationJob(
        "notifications.unknown-type",
        {},
      );
      expect(result.skipped).toBe(true);
      expect(result.reason).toBe("unknown_job_name");
    });
  });

  describe("sendScheduledReminders", () => {
    it("returns zero when no users qualify", async () => {
      mockServiceQuery.mockResolvedValueOnce({ rows: [{ policy: {} }] });
      mockServiceQuery.mockResolvedValueOnce({
        rows: [
          {
            scanned: 0,
            next_cursor: null,
            reminders_sent: 0,
            emails_queued: 0,
          },
        ],
      });
      const res = await notificationService.sendScheduledReminders({
        inactivityHours: 48,
      });
      expect(res).toEqual({ remindersSent: 0, emailsQueued: 0 });
      expect(mockServiceQuery.mock.calls[1][1][2]).toBe(48);
    });

    it("atomically pages 451 eligible recipients, with durable markers and no direct email fanout", async () => {
      const claimed = new Set();
      const notified = [];
      const pending = [];
      const allUsers = Array.from({ length: 455 }, (_, index) => ({
        id: index + 1,
        active: index !== 2,
        deleted: index === 3,
        optedOut: index === 4,
        hasRecentActivity: index === 5,
        emailOptedOut: index % 4 === 0,
        recentNotification: index % 5 === 0,
      }));
      let failedSecondPage = false;
      let injectFailure = true;
      mockServiceQuery.mockImplementation(async (sql, params) => {
        if (sql.includes("SELECT site_config")) {
          return { rows: [{ policy: { notificationFrequency: "daily" } }] };
        }
        expect(sql).toContain("u.is_active = true");
        expect(sql).toContain("COALESCE(u.is_deleted, false) = false");
        expect(sql).toContain("p.test_reminders");
        expect(sql).toContain("p.email_notifications");
        expect(sql).toContain("NOT EXISTS");
        expect(sql).toContain("INSERT INTO outbox_events");
        expect(sql).toContain("ON CONFLICT (id) DO NOTHING");
        expect(sql).toContain("FROM marked");
        expect(sql).toContain("INSERT INTO notifications");
        expect(sql).toContain("'test_reminder', 'in_app'");
        const [cursor, pageSize, hours, slot, sendEmail, days] = params;
        expect(pageSize).toBe(200);
        expect(hours).toBe(24);
        expect(days).toBe(1);
        if (cursor > 0 && !failedSecondPage && injectFailure) {
          failedSecondPage = true;
          throw new Error("transient DB error");
        }
        const page = allUsers
          .filter(
            (user) =>
              user.id > cursor &&
              user.active &&
              !user.deleted &&
              !user.optedOut &&
              !user.hasRecentActivity,
          )
          .slice(0, pageSize);
        let added = 0;
        let emails = 0;
        for (const user of page) {
          const key = `${slot}:${user.id}`;
          if (claimed.has(key)) continue;
          claimed.add(key);
          added++;
          notified.push(user.id);
          if (sendEmail && !user.emailOptedOut && !user.recentNotification) {
            emails++;
            pending.push(user.id);
          }
        }
        return {
          rows: [
            {
              scanned: page.length,
              next_cursor: page.at(-1)?.id ?? null,
              reminders_sent: added,
              emails_queued: emails,
            },
          ],
        };
      });
      const scheduledAt = Date.now();
      await expect(
        notificationService.sendScheduledReminders({ scheduledAt }),
      ).rejects.toThrow("transient DB error");
      expect(notified).toHaveLength(200);

      injectFailure = false;
      const result = await notificationService.sendScheduledReminders({
        scheduledAt,
      });
      const eligible = allUsers.filter(
        (user) =>
          user.active &&
          !user.deleted &&
          !user.optedOut &&
          !user.hasRecentActivity,
      );
      expect(notified).toEqual(eligible.map((user) => user.id));
      expect(pending).toEqual(
        eligible
          .filter((user) => !user.emailOptedOut && !user.recentNotification)
          .map((user) => user.id),
      );
      expect(result.remindersSent).toBe(251);
      expect(mockInsertOne).not.toHaveBeenCalled();
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockSendNotificationEmail).not.toHaveBeenCalled();
      // First run 3 calls (policy + 2 pages), retry 4 calls (policy + 3 pages).
      expect(mockServiceQuery).toHaveBeenCalledTimes(7);
      expect(
        await notificationService.sendScheduledReminders({ scheduledAt }),
      ).toEqual({ remindersSent: 0, emailsQueued: 0 });
      expect(notified).toHaveLength(451);
    });

    it("queues no email when policy is disabled and skips an old repeat window", async () => {
      mockServiceQuery.mockResolvedValueOnce({
        rows: [
          { policy: { emailOnRegistration: false, emailOnPayment: false } },
        ],
      });
      mockServiceQuery.mockResolvedValueOnce({
        rows: [
          { scanned: 1, next_cursor: 201, reminders_sent: 1, emails_queued: 0 },
        ],
      });
      expect(await notificationService.sendScheduledReminders()).toEqual({
        remindersSent: 1,
        emailsQueued: 0,
      });
      expect(mockServiceQuery.mock.calls[1][1][4]).toBe(false);
      expect(
        await notificationService.sendScheduledReminders({
          scheduledAt: Date.now() - 7 * 3600000,
        }),
      ).toMatchObject({ skipped: "stale_window" });
      expect(mockServiceQuery).toHaveBeenCalledTimes(2);
    });

    it("delivers only the claimed current recipient and acknowledges sent state", async () => {
      const payload = {
        userId: 42,
        notificationUuid: "432e1b2d-a03c-4d9f-a1f7-b5ace2e4e771",
      };
      mockServiceQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 502,
              email: "receiver@example.invalid",
              title: "T",
              message: "M",
            },
          ],
        })
        .mockResolvedValueOnce({ rowCount: 1 });
      await expect(
        notificationService.handleNotificationJob(
          "notifications.scheduled-reminder-email",
          payload,
        ),
      ).resolves.toEqual({ success: true });
      expect(mockSendNotificationEmail).toHaveBeenCalledWith(
        "receiver@example.invalid",
        "T",
        "M",
        null,
        { direct: true },
      );
      const [claimSql, claimParams] = mockServiceQuery.mock.calls[0];
      expect(claimSql).toContain(
        "n.public_id_uuid = $1::uuid AND n.user_id = $2::int",
      );
      expect(claimSql).toContain("p.email_notifications");
      expect(claimParams.slice(0, 2)).toEqual([
        payload.notificationUuid,
        payload.userId,
      ]);
      expect(mockServiceQuery.mock.calls[1][0]).toContain("array_append");
      expect(mockServiceQuery.mock.calls[1][1]).toEqual([
        502,
        42,
        claimParams[3],
      ]);

      mockServiceQuery
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });
      expect(
        await notificationService.handleNotificationJob(
          "notifications.scheduled-reminder-email",
          payload,
        ),
      ).toEqual({ skipped: true });
      expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
    });

    it("releases only its own claim and retries an acknowledged email failure", async () => {
      const payload = {
        userId: 42,
        notificationUuid: "432e1b2d-a03c-4d9f-a1f7-b5ace2e4e771",
      };
      mockServiceQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 502,
              email: "receiver@example.invalid",
              title: "T",
              message: "M",
            },
          ],
        })
        .mockResolvedValueOnce({ rowCount: 1 });
      mockSendNotificationEmail.mockResolvedValueOnce({ success: false });
      await expect(
        notificationService.handleNotificationJob(
          "notifications.scheduled-reminder-email",
          payload,
        ),
      ).rejects.toThrow("Scheduled reminder email delivery failed");
      expect(mockServiceQuery.mock.calls[1][0]).toContain(
        "metadata->>'scheduledEmailClaim' = $3",
      );
      expect(mockServiceQuery.mock.calls[1][1]).toEqual([
        502,
        42,
        mockServiceQuery.mock.calls[0][1][3],
      ]);
    });

    it("does not send when another lease is active", async () => {
      const payload = {
        userId: 42,
        notificationUuid: "432e1b2d-a03c-4d9f-a1f7-b5ace2e4e771",
      };
      mockServiceQuery
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });
      await expect(
        notificationService.handleNotificationJob(
          "notifications.scheduled-reminder-email",
          payload,
        ),
      ).rejects.toThrow("already in progress");
      expect(mockSendNotificationEmail).not.toHaveBeenCalled();
    });
  });
});
