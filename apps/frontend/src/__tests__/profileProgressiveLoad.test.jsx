import { act, render, screen } from "@testing-library/react";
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
  default: () => null,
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
  default: () => null,
}));
vi.mock("../pages/dashboard/profile/ProfileHeader", () => ({
  default: ({ userStats }) => (
    <div data-testid="stats">
      {userStats.testsAttempted}/{userStats.streak}
    </div>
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
