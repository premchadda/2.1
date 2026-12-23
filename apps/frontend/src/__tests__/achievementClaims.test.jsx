import { fireEvent, render, screen, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import Achievements from "../pages/dashboard/Achievements";
import { getAchievements, checkAchievements } from "../shared/lib/dataService";

const mockedAuth = vi.hoisted(() => ({ user: { id: 73, name: "Learner" } }));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => mockedAuth,
}));
vi.mock("../shared/lib/dataService", () => ({
  getAchievements: vi.fn(),
  checkAchievements: vi.fn(),
}));
vi.mock("react-hot-toast", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const eligible = {
  id: "first-test",
  title: "First Steps",
  description: "Complete your first test",
  icon: "🏆",
  category: "milestone",
  requirement: { count: 1 },
  earned: false,
  claimable: true,
  currentValue: 19,
  progress: 100,
};
const unavailable = {
  id: "speed-demon",
  title: "Speed Demon",
  description: "Time remaining",
  category: "performance",
  requirement: { count: 120 },
  earned: false,
  claimable: false,
  trackingReason: "not-tracked",
  currentValue: null,
  progress: null,
};
function response(earned = false) {
  return {
    data: {
      success: true,
      data: [
        {
          ...eligible,
          earned,
          claimable: !earned,
          earnedAt: earned ? "2026-12-23T00:00:00Z" : null,
        },
        unavailable,
      ],
      summary: {
        earned: earned ? 1 : 0,
        total: 2,
        percentage: earned ? 50 : 0,
        recentAchievements: [],
      },
    },
  };
}

it("shows achieved criteria as claimable, not earned, and only displays earned after an explicit claim with persisted readback", async () => {
  getAchievements
    .mockReset()
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response(true));
  checkAchievements
    .mockReset()
    .mockResolvedValue({
      data: { success: true, newAchievements: [eligible] },
    });
  render(
    <HelmetProvider>
      <MemoryRouter>
        <Achievements />
      </MemoryRouter>
    </HelmetProvider>,
  );
  const card = await screen.findByRole("heading", { name: "First Steps" });
  expect(
    within(card.parentElement).getByText("Ready to claim"),
  ).toBeInTheDocument();
  expect(within(card.parentElement).getByText("19 / 1")).toBeInTheDocument();
  expect(screen.queryByText("0 / 120")).not.toBeInTheDocument();
  expect(screen.getByText("Progress not tracked yet")).toBeInTheDocument();
  expect(checkAchievements).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Check for New Achievements" }),
  );
  expect(await screen.findByText(/Earned Badges/)).toBeInTheDocument();
  expect(screen.queryByText("Ready to claim")).not.toBeInTheDocument();
  expect(checkAchievements).toHaveBeenCalledTimes(1);
  expect(getAchievements).toHaveBeenCalledTimes(2);
});
