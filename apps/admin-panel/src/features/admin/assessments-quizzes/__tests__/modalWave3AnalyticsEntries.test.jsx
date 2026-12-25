import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import LeaderboardResultsUnified from "../../analytics-insights/LeaderboardResultsUnified";
import DeepAnalytics from "../../analytics-insights/DeepAnalytics";

const mocks = vi.hoisted(() => ({
  isAdmin: () => true,
  get: vi.fn(),
  getLeaderboardAttempts: vi.fn(),
  getLeaderboards: vi.fn(),
  getLeaderboardStats: vi.fn(),
  createLeaderboard: vi.fn(),
}));
vi.mock("../../../../shared/lib/dataService", () => ({
  apiClient: { get: mocks.get },
  adminAPI: mocks,
}));
vi.mock("../../../../shared/providers/AuthContext", () => ({
  useAuth: () => ({ isAdmin: mocks.isAdmin, user: { permissions: ["*"] } }),
}));
const candidate = {
  id: 9,
  name: "Fixture Candidate",
  email: "fixture@example.invalid",
  engagementLevel: "engaged",
  engagementScore: 10,
  testsCompleted: 2,
  avgScore: 70,
};
const entry = {
  userId: 9,
  userName: "Fixture Candidate",
  userEmail: "fixture@example.invalid",
  attemptId: 11,
  testId: 22,
  testTitle: "Mock test",
  score: 20,
  totalMarks: 50,
  timeSpent: 45,
  accuracy: 70,
  rank: 1,
  percentile: 80,
  submittedAt: "2026-01-01",
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockImplementation((url) =>
    Promise.resolve({
      data: {
        data:
          url === "/admin/analytics/deep/engagement"
            ? { users: [candidate] }
            : [],
      },
    }),
  );
  mocks.getLeaderboardAttempts.mockResolvedValue({ data: { data: [entry] } });
  mocks.getLeaderboards.mockResolvedValue({ data: { data: [] } });
  mocks.getLeaderboardStats.mockResolvedValue({ data: { data: null } });
});
describe("analytics modal public entries", () => {
  it("ID 53 keyboard opens a candidate inspection and restores candidate row", async () => {
    render(<DeepAnalytics />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Candidate Engagement" }),
    );
    const row = await screen.findByRole("row", {
      name: "Inspect candidate Fixture Candidate",
    });
    row.focus();
    fireEvent.keyDown(row, { key: "Enter" });
    const dialog = screen.getByRole("dialog", { name: "Inspect candidate" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(row).toHaveFocus();
  });
  it("ID 55 keyboard opens and restores realtime ranking candidate row", async () => {
    render(
      <MemoryRouter>
        <LeaderboardResultsUnified />
      </MemoryRouter>,
    );
    const row = await screen.findByRole("row", {
      name: "Inspect candidate Fixture Candidate",
    });
    row.focus();
    fireEvent.keyDown(row, { key: " " });
    const dialog = screen.getByRole("dialog", { name: "Inspect candidate" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(row).toHaveFocus();
  });
  it("ID 54 pending create retains dialog and submitted values, then restores the opener", async () => {
    let finish;
    mocks.createLeaderboard.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <MemoryRouter>
        <LeaderboardResultsUnified />
      </MemoryRouter>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Leaderboard Configs/i }),
    );
    const trigger = await screen.findByRole("button", {
      name: "New Leaderboard",
    });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Create Leaderboard" });
    fireEvent.change(within(dialog).getByLabelText("Leaderboard Name"), {
      target: { value: "Fixture ranking" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create Leaderboard" }),
    );
    expect(mocks.createLeaderboard).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Fixture ranking" }),
    );
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    await act(async () => finish({ data: { success: true } }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});
