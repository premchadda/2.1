import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import Profile from "../pages/dashboard/Profile";

const mocks = vi.hoisted(() => {
  const user = { id: 33, name: "Learner" };
  return {
    user,
    auth: { user, authResolved: true, loading: false },
    getUserAnalytics: vi.fn(),
    getUserStreak: vi.fn(),
    getExams: vi.fn(),
    userAPI: {
      getProfile: vi.fn(),
      getEnrolledSeries: vi.fn(),
      getAttempts: vi.fn(),
    },
  };
});
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => mocks.auth,
}));
vi.mock("../shared/context/ThemeContext", () => ({
  useTheme: () => ({}),
}));
vi.mock("@trstprep/shared-hooks", () => ({
  useProPass: () => ({}),
}));
vi.mock("../shared/lib/dataService", () => ({
  getUserAnalytics: mocks.getUserAnalytics,
  getUserStreak: mocks.getUserStreak,
  getExams: mocks.getExams,
  userAPI: mocks.userAPI,
}));
vi.mock("../shared/components/common/ImageCropperModal", () => ({
  default: () => null,
}));
vi.mock("../shared/components/common/ConfirmModal", () => ({
  useConfirm: () => ({}),
}));
vi.mock("../pages/dashboard/profile/ProfilePersonalTab", () => ({
  default: ({ setShowLocationModal }) => (
    <button onClick={() => setShowLocationModal(true)}>
      Select fixture location
    </button>
  ),
}));
vi.mock("../pages/dashboard/profile/ProfileTabs", () => ({
  default: () => null,
}));
vi.mock("../pages/dashboard/profile/ProfileSecurityTab", () => ({
  default: () => null,
}));
vi.mock("../pages/dashboard/profile/ProfileProTab", () => ({
  default: () => null,
}));
vi.mock("../pages/dashboard/profile/ProfileFeaturesTab", () => ({
  default: () => null,
}));
vi.mock("../pages/dashboard/profile/ProfileExamsTab", () => ({
  default: ({ setShowUnenrollConfirm, enrolledTestSeries }) => (
    <>
      {enrolledTestSeries.map((series) => (
        <span key={series.id} data-testid={`progress-${series.id}`}>
          {series.done}/{series.tests}
        </span>
      ))}
      <button
        onClick={() =>
          setShowUnenrollConfirm({
            type: "series",
            item: { id: 1, title: "Fixture series" },
          })
        }
      >
        Unenroll fixture
      </button>
    </>
  ),
}));
vi.mock("../pages/dashboard/profile/ProfileHeader", () => ({
  default: ({ userStats, handlePhotoClick }) => (
    <>
      <div data-testid="stats">
        {userStats.testsAttempted}/{userStats.streak}
      </div>
      <button onClick={handlePhotoClick}>Photo fixture</button>
    </>
  ),
}));

it("renders real header stats before slower exam, enrollment, and attempt requests resolve", async () => {
  let finishCatalog;
  let finishEnrollment;
  let finishAttempts;
  mocks.getExams.mockReturnValue(
    new Promise((resolve) => {
      finishCatalog = resolve;
    }),
  );
  mocks.userAPI.getEnrolledSeries.mockReturnValue(
    new Promise((resolve) => {
      finishEnrollment = resolve;
    }),
  );
  mocks.userAPI.getAttempts.mockReturnValue(
    new Promise((resolve) => {
      finishAttempts = resolve;
    }),
  );
  mocks.getUserAnalytics.mockResolvedValue({ totalTests: 12 });
  mocks.getUserStreak.mockResolvedValue({
    data: { data: { currentStreak: 3 } },
  });
  mocks.userAPI.getProfile.mockResolvedValue({ data: { data: mocks.user } });
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={["/profile?tab=personal"]}>
        <Profile />
      </MemoryRouter>
    </HelmetProvider>,
  );
  expect(await screen.findByText("12/3")).toBeInTheDocument();
  expect(mocks.getExams).toHaveBeenCalledTimes(1);
  expect(mocks.userAPI.getEnrolledSeries).toHaveBeenCalledTimes(1);
  expect(mocks.userAPI.getAttempts).toHaveBeenCalledTimes(1);
  await act(async () => {
    finishCatalog([]);
    finishEnrollment({ data: { data: [] } });
    finishAttempts({ data: { data: [] } });
  });
  expect(screen.getByText("12/3")).toBeInTheDocument();
});

it("clears previous profile stats and uses the next account's explicit analytics cache key", async () => {
  mocks.auth.user = { id: 33, name: "First" };
  mocks.getUserAnalytics.mockImplementation(async ({ userId }) => ({
    totalTests: userId === "33" ? 42 : 81,
  }));
  mocks.getUserStreak.mockImplementation(async () => ({
    data: { data: { currentStreak: mocks.auth.user.id === 33 ? 4 : 8 } },
  }));
  mocks.userAPI.getProfile.mockImplementation(async () => ({
    data: { data: mocks.auth.user },
  }));
  mocks.getExams.mockResolvedValue([]);
  mocks.userAPI.getEnrolledSeries.mockResolvedValue({ data: { data: [] } });
  mocks.userAPI.getAttempts.mockResolvedValue({ data: { data: [] } });
  const page = () => (
    <HelmetProvider>
      <MemoryRouter initialEntries={["/profile?tab=personal"]}>
        <Profile />
      </MemoryRouter>
    </HelmetProvider>
  );
  const view = render(page());
  expect(await screen.findByText("42/4")).toBeInTheDocument();
  mocks.auth.user = { id: 44, name: "Second" };
  view.rerender(page());
  expect(screen.queryByText("42/4")).not.toBeInTheDocument();
  expect(await screen.findByText("81/8")).toBeInTheDocument();
  expect(mocks.getUserAnalytics).toHaveBeenCalledWith({
    userId: "33",
    retries: 1,
  });
  expect(mocks.getUserAnalytics).toHaveBeenCalledWith({
    userId: "44",
    retries: 1,
  });
  expect(mocks.getUserStreak).toHaveBeenLastCalledWith(
    expect.objectContaining({ signal: expect.anything() }),
  );
});

it.each([
  ["personal", "Photo fixture", "Profile Picture"],
  ["personal", "Select fixture location", "Select Location"],
  ["exams", "Unenroll fixture", "Unenroll from series?"],
])(
  "opens the profile %s route's %s modal and restores its trigger (IDs 5/6/7)",
  async (tab, button, title) => {
    const user = { id: 55, name: "Fixture", avatar: "/api/users/me/avatar" };
    mocks.auth.user = user;
    mocks.getUserAnalytics.mockResolvedValue({ totalTests: 0 });
    mocks.getUserStreak.mockResolvedValue({
      data: { data: { currentStreak: 0 } },
    });
    mocks.userAPI.getProfile.mockResolvedValue({ data: { data: user } });
    mocks.getExams.mockResolvedValue([]);
    mocks.userAPI.getEnrolledSeries.mockResolvedValue({ data: { data: [] } });
    mocks.userAPI.getAttempts.mockResolvedValue({ data: { data: [] } });
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={[`/profile?tab=${tab}`]}>
          <Profile />
        </MemoryRouter>
      </HelmetProvider>,
    );
    const opener = await screen.findByRole("button", { name: button });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: title });
    expect(dialog.contains(document.activeElement)).toBe(true);
    if (title === "Unenroll from series?")
      expect(
        within(dialog).getByRole("button", { name: "Cancel" }),
      ).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  },
);

it("preserves current permanent inventory even with more historical attempts", async () => {
  mocks.auth.user = {
    id: 33,
    name: "Learner",
    attemptedTests: { 1: 310, 33: 12 },
  };
  mocks.getUserAnalytics.mockResolvedValue({ totalTests: 322 });
  mocks.getUserStreak.mockResolvedValue({
    data: { data: { currentStreak: 0 } },
  });
  mocks.userAPI.getProfile.mockResolvedValue({
    data: { data: mocks.auth.user },
  });
  mocks.getExams.mockResolvedValue([]);
  mocks.userAPI.getEnrolledSeries.mockResolvedValue({
    data: {
      data: [
        {
          id: 1,
          title: "CGL Tier 1",
          examId: 99,
          permanentTests: 295,
          totalTests: 300,
          permanentCompletedTests: 8,
        },
        {
          id: 33,
          title: "CGL Tier 2",
          examId: 99,
          permanentTests: 0,
          totalTests: 12,
          permanentCompletedTests: 0,
        },
      ],
    },
  });
  mocks.userAPI.getAttempts.mockResolvedValue({
    data: { data: [{ id: 81, testId: 5, seriesId: 1, type: "quiz" }] },
  });
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={["/profile?tab=exams"]}>
        <Profile />
      </MemoryRouter>
    </HelmetProvider>,
  );
  expect(await screen.findByTestId("progress-1")).toHaveTextContent("8/295");
  expect(await screen.findByTestId("progress-33")).toHaveTextContent("0/0");
  expect(await screen.findByText("322/0")).toBeInTheDocument();
});
