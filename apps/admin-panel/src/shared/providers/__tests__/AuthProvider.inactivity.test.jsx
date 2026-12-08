// @vitest-environment happy-dom
import { describe, test, expect, vi, beforeEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  getMe: vi.fn(),
  logout: vi.fn(),
  toast: vi.fn(),
  toastError: vi.fn(),
  toastDismiss: vi.fn(),
  clearAuthTokens: vi.fn(),
  clearWebSocket: vi.fn(),
  useInactivityTimeout: vi.fn(),
}));

vi.mock("../../hooks/useInactivityTimeout.js", () => ({
  useInactivityTimeout: mocks.useInactivityTimeout,
}));

vi.mock("react-hot-toast", () => ({
  toast: Object.assign(mocks.toast, {
    error: mocks.toastError,
    dismiss: mocks.toastDismiss,
  }),
}));

vi.mock("../../lib/dataService.js", () => ({
  authAPI: {
    getMe: mocks.getMe,
    logout: mocks.logout,
  },
  userAPI: { updateProfile: vi.fn() },
}));

vi.mock("../../lib/queryClientRegistry.js", () => ({
  getQueryClient: () => null,
}));

vi.mock("../../lib/refreshLock.js", () => ({
  withRefreshLock: (fn) => fn(),
}));

vi.mock("../../hooks/useWebSocket", () => ({
  useWebSocket: () => ({
    isConnected: false,
    socket: null,
    on: vi.fn(() => vi.fn()),
    emit: vi.fn(),
  }),
  clearWebSocket: mocks.clearWebSocket,
}));

vi.mock("../authSession.js", () => ({
  ADMIN_USER_CACHE_KEY: "test_admin_user_profile",
  applyAuthSession: vi.fn(),
  clearAuthTokens: mocks.clearAuthTokens,
  getInitialUser: () => null,
  saveUserCache: vi.fn(),
}));

vi.mock("@trstprep/shared-config", async (importOriginal) => ({
  ...(await importOriginal()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  getCsrfToken: vi.fn(),
}));

vi.mock("../../types", () => ({
  mapUserToFrontend: (user) => user,
}));

import { AuthProvider } from "../AuthProvider.jsx";
import { SESSION_CONFIG } from "../sessionConfig.js";

const renderProvider = () =>
  render(
    <MemoryRouter initialEntries={["/admin"]}>
      <AuthProvider>
        <Routes>
          <Route path="/admin" element={<div data-testid="admin-home" />} />
          <Route path="/login" element={<div data-testid="login" />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );

const latestOptions = () => mocks.useInactivityTimeout.mock.calls.at(-1)[0];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getMe.mockResolvedValue({
    data: { data: { id: 1, name: "Admin", role: "admin" } },
  });
  mocks.logout.mockResolvedValue(undefined);
});

describe("AuthProvider inactivity wiring", () => {
  test("enforces SESSION_CONFIG.inactivityTimeout and signs out through logout()", async () => {
    renderProvider();
    await waitFor(() => expect(mocks.useInactivityTimeout).toHaveBeenCalled());

    const options = latestOptions();
    expect(options.enabled).toBe(true);
    expect(options.timeoutMs).toBe(SESSION_CONFIG.inactivityTimeout);
    expect(options.warningMs).toBe(SESSION_CONFIG.inactivityWarning);

    await act(async () => {
      await options.onTimeout();
    });

    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(mocks.clearAuthTokens).toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Signed out due to inactivity.",
      expect.objectContaining({ id: "admin-inactivity-toast" }),
    );
    expect(screen.getByTestId("login")).toBeInTheDocument();
  });

  test("stays disabled when there is no authenticated user", async () => {
    mocks.getMe.mockRejectedValue(
      Object.assign(new Error("unauthorized"), {
        response: { status: 401 },
      }),
    );
    renderProvider();
    await waitFor(() => expect(mocks.useInactivityTimeout).toHaveBeenCalled());

    expect(latestOptions().enabled).toBe(false);
  });

  test("shows and dismisses the pre-timeout warning", async () => {
    renderProvider();
    await waitFor(() => expect(mocks.useInactivityTimeout).toHaveBeenCalled());

    const options = latestOptions();
    act(() => options.onWarning());
    expect(mocks.toast).toHaveBeenCalledWith(
      "You will be signed out in 1 minute due to inactivity.",
      expect.objectContaining({ id: "admin-inactivity-warning" }),
    );

    act(() => options.onWarningDismiss());
    expect(mocks.toastDismiss).toHaveBeenCalledWith("admin-inactivity-warning");
  });
});
