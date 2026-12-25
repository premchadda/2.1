import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Notifications from "../pages/dashboard/Notifications";
import NavbarNotifications from "../shared/components/layout/NavbarNotifications";
import QuestionDiscussionPage from "../pages/community/QuestionDiscussionPage";
import { notificationTarget } from "../shared/utils/notificationState";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const { api, list, read, readAll, del, clear } = vi.hoisted(() => ({
  api: { get: vi.fn() },
  list: vi.fn(),
  read: vi.fn(),
  readAll: vi.fn(),
  del: vi.fn(),
  clear: vi.fn(),
}));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: 42, name: "Learner" } }),
}));
vi.mock("../shared/lib/dataService", () => ({
  apiClient: api,
  isCancel: () => false,
  getNotifications: list,
  markNotificationRead: read,
  markAllNotificationsRead: readAll,
  deleteNotification: del,
  clearAllNotifications: clear,
  getErrorStatus: (err) => err?.status,
  getErrorMessage: (err) => err?.message,
}));
const data = (rows, unreadCount, total) => ({
  data: { success: true, data: rows, unreadCount, pagination: { total } },
});
const notices = Array.from({ length: 45 }, (_, i) => ({
  id: i + 1,
  title: `Record ${i + 1}`,
  message: "Learner notification",
  type: "system",
  read: i < 22,
  isRead: i < 22,
  createdAt: "2026-11-01T00:00:00.000Z",
}));
function Destination() {
  return (
    <p data-testid="destination">
      {useLocation().pathname}
      {useLocation().search}
    </p>
  );
}

describe("learner notification history and navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    list.mockImplementation(async ({ page, limit, readOnly, unreadOnly }) => {
      const filtered = notices.filter((n) =>
        readOnly ? n.read : unreadOnly ? !n.read : true,
      );
      return data(
        filtered.slice((page - 1) * limit, page * limit),
        23,
        filtered.length,
      );
    });
    api.get.mockResolvedValue(data(notices.slice(0, 10), 23, 45));
    read.mockResolvedValue({ data: { success: true, count: 1 } });
    readAll.mockResolvedValue({ data: { success: true, count: 23 } });
    del.mockResolvedValue({ data: { success: true, count: 1 } });
    clear.mockResolvedValue({ data: { success: true, count: 45 } });
  });
  const mount = (path = "/notifications") =>
    render(
      <MemoryRouter initialEntries={[path]} future={ROUTER_FUTURE_FLAGS}>
        <NavbarNotifications />
        <Routes>
          <Route path="/notifications" element={<Notifications />} />
          <Route
            path="/discussions/:questionId"
            element={<QuestionDiscussionPage />}
          />
          <Route path="*" element={<Destination />} />
        </Routes>
      </MemoryRouter>,
    );

  it("shows server totals for global badge, pages old read notices, and shares the first page with navbar", async () => {
    mount();
    expect(
      await screen.findByRole("heading", { name: "Record 1" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Notifications, 23 unread" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "All (45)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Unread (23)" }),
    ).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Read (22)" }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ readOnly: true, page: 1, limit: 20 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    expect(
      await screen.findByText("1 of 2 pages · 22 notifications"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next", exact: true }));
    expect(
      await screen.findByRole("heading", { name: "Record 22" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Record 1", exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("2 of 2 pages · 22 notifications"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Notifications, 23 unread" }),
    ).toBeInTheDocument();
  });

  it("does not write or decrement when opening a previously read result and preserves exact attempt id", async () => {
    api.get.mockResolvedValueOnce(
      data(
        [
          {
            id: 1,
            title: "Old result",
            read: true,
            type: "result_declared",
            metadata: { seriesSlug: "ssc", testId: 7, attemptId: "att_old" },
          },
        ],
        23,
        45,
      ),
    );
    mount("/home");
    fireEvent.click(
      await screen.findByRole("button", { name: "Notifications, 23 unread" }),
    );
    const row = await screen.findByRole("button", { name: /Old result/ });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(await screen.findByTestId("destination")).toHaveTextContent(
      "/ssc/tests/7/result?attemptId=att_old",
    );
    expect(read).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Notifications, 23 unread" }),
    ).toBeInTheDocument();
  });

  it("opens an actual exact question discussion notification route and closes via Escape", async () => {
    list.mockResolvedValueOnce(
      data(
        [
          {
            id: 3,
            title: "Reply to your question",
            read: true,
            type: "system",
            metadata: {
              notificationType: "discussion",
              questionId: "q_question1",
            },
            link: "/discussions/q_question1",
          },
        ],
        0,
        1,
      ),
    );
    api.get.mockImplementation(async (url) =>
      url.includes("/comments")
        ? {
            data: {
              data: [
                {
                  id: 99,
                  text: "Fixture comment",
                  userName: "Alice",
                  userId: 7,
                },
              ],
            },
          }
        : data(notices.slice(0, 10), 23, 45),
    );
    mount();
    fireEvent.keyDown(
      await screen.findByRole("button", {
        name: "Open notification: Reply to your question",
      }),
      { key: "Enter" },
    );
    expect(
      await screen.findByRole("dialog", { name: "Question Discussions" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Fixture comment")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith(
      "/api/questions/q_question1/comments",
      expect.anything(),
    );
    fireEvent.keyDown(
      within(
        screen.getByRole("dialog", { name: "Question Discussions" }),
      ).getByRole("button", { name: "Close discussions panel" }),
      { key: "Escape" },
    );
    expect(
      await screen.findByRole("heading", { name: "Notifications" }),
    ).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });

  it("does not invent unsafe links or fake results for incomplete reminders", () => {
    expect(
      notificationTarget({ type: "result_declared", metadata: { testId: 7 } }),
    ).toBe("/attempted-tests");
    expect(
      notificationTarget({ type: "test_reminder", metadata: { testId: 7 } }),
    ).toBeNull();
    expect(
      notificationTarget({ type: "test_reminder", link: "/ssc/tests/7" }),
    ).toBe("/ssc/tests/7/instructions");
    expect(
      notificationTarget({ type: "offer", link: "https://example.com/offer" }),
    ).toBe("https://example.com/offer");
    expect(
      notificationTarget({ type: "system", link: "javascript:alert(1)" }),
    ).toBeNull();
    expect(
      notificationTarget({ type: "system", link: "//evil.example" }),
    ).toBeNull();
  });
});
