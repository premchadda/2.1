import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  twoFactorStatus: vi.fn(),
  getUsersTwoFactorOverview: vi.fn(),
  getTransactions: vi.fn(),
  getPaymentStats: vi.fn(),
  refundPayment: vi.fn(),
  getModerationDoubts: vi.fn(),
  getModerationStats: vi.fn(),
  getResults: vi.fn(),
  useAdminSessions: vi.fn(),
  useAdminSessionStats: vi.fn(),
  confirmOnce: vi.fn(),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  }),
  searchParams: new URLSearchParams(),
  setSearchParams: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  Link: ({ children, to, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useSearchParams: () => [mocks.searchParams, mocks.setSearchParams],
  useOutletContext: () => ({ canViewItem: () => true }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("../../../shared/providers/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 1, permissions: ["*"] },
    isAdmin: () => true,
    on: vi.fn(),
    socket: null,
  }),
}));

vi.mock("react-hot-toast", () => ({
  default: mocks.toast,
  toast: mocks.toast,
}));

vi.mock("../../../shared/components/common/ConfirmModal", () => ({
  confirmOnce: (...args) => mocks.confirmOnce(...args),
  useConfirm: () => ({
    confirm: (...args) => mocks.confirmOnce(...args),
    ConfirmDialog: null,
  }),
}));

vi.mock("../../../shared/hooks/useWebSocket", () => ({
  useWebSocket: () => ({
    isConnected: false,
    on: () => () => {},
    emit: vi.fn(),
  }),
}));

vi.mock("../../../shared/hooks/useAdminQueries", () => ({
  useAdminSessions: (...args) => mocks.useAdminSessions(...args),
  useAdminSessionStats: (...args) => mocks.useAdminSessionStats(...args),
}));

vi.mock("../../../shared/lib/dataService.js", () => {
  const client = {
    get: (...args) => mocks.get(...args),
    post: (...args) => mocks.post(...args),
    put: (...args) => mocks.put(...args),
    delete: (...args) => mocks.delete(...args),
  };
  return {
    apiClient: client,
    authAPI: {
      twoFactorStatus: (...args) => mocks.twoFactorStatus(...args),
    },
    adminAPI: {
      apiClient: client,
      getUsersTwoFactorOverview: (...args) =>
        mocks.getUsersTwoFactorOverview(...args),
      getTransactions: (...args) => mocks.getTransactions(...args),
      getPaymentStats: (...args) => mocks.getPaymentStats(...args),
      refundPayment: (...args) => mocks.refundPayment(...args),
      getModerationDoubts: (...args) => mocks.getModerationDoubts(...args),
      getModerationStats: (...args) => mocks.getModerationStats(...args),
      getResults: (...args) => mocks.getResults(...args),
    },
  };
});

vi.mock("../../../shared/lib/dataService", () => {
  const client = {
    get: (...args) => mocks.get(...args),
    post: (...args) => mocks.post(...args),
    put: (...args) => mocks.put(...args),
    delete: (...args) => mocks.delete(...args),
  };
  return {
    apiClient: client,
    authAPI: {
      twoFactorStatus: (...args) => mocks.twoFactorStatus(...args),
    },
    adminAPI: {
      apiClient: client,
      getUsersTwoFactorOverview: (...args) =>
        mocks.getUsersTwoFactorOverview(...args),
      getTransactions: (...args) => mocks.getTransactions(...args),
      getPaymentStats: (...args) => mocks.getPaymentStats(...args),
      refundPayment: (...args) => mocks.refundPayment(...args),
      getModerationDoubts: (...args) => mocks.getModerationDoubts(...args),
      getModerationStats: (...args) => mocks.getModerationStats(...args),
      getResults: (...args) => mocks.getResults(...args),
    },
  };
});

import BackupsManager from "../system-settings/BackupsManager";
import SystemHealthMonitor from "../system-settings/SystemHealthMonitor";
import TwoFactorManager from "../system-settings/TwoFactorManager";
import ActiveSessionsManager from "../system-settings/ActiveSessionsManager";
import AdminSettings from "../system-settings/AdminSettings";
import SubscriptionPlansManager from "../subscriptions-monetization/SubscriptionPlansManager";
import PaymentsManager from "../subscriptions-monetization/PaymentsManager";
import ModerationManager from "../moderation/ModerationManager";
import UsersManager from "../users-enrollments/UsersManager";
import EnrollmentsManager from "../users-enrollments/EnrollmentsManager";
import ResultsManager from "../audit-compliance/ResultsManager";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.searchParams = new URLSearchParams();
  mocks.confirmOnce.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
});

describe("Admin Management UI Fixes", () => {
  it("BackupsManager shows error toast instead of downloading JSON error blob", async () => {
    mocks.get.mockImplementation((url) => {
      if (url === "/admin/backups") {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: "b1", name: "Daily", status: "completed" }],
          },
        });
      }
      if (url === "/admin/backups/b1/download") {
        const errBlob = new Blob(
          [JSON.stringify({ message: "File missing" })],
          {
            type: "application/json",
          },
        );
        return Promise.resolve({
          headers: { "content-type": "application/json" },
          data: errBlob,
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });

    render(<BackupsManager />);
    await screen.findByText("Daily");
    fireEvent.click(screen.getByTitle("Download Backup"));

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalledWith("File missing");
    });
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("SystemHealthMonitor shows error/unknown instead of Healthy on fetch failure", async () => {
    mocks.get.mockRejectedValue(new Error("Network down"));
    render(<SystemHealthMonitor />);

    await screen.findByText("Unable to fetch system health");
    expect(screen.queryByText("Healthy")).not.toBeInTheDocument();
    expect(screen.getByText("Error")).toBeInTheDocument();
    expect(screen.getByText("down")).toBeInTheDocument();
  });

  it("TwoFactorManager treats null status as unavailable instead of ON", async () => {
    mocks.twoFactorStatus.mockRejectedValue(new Error("500"));
    mocks.getUsersTwoFactorOverview.mockResolvedValue({
      data: { success: true, data: [] },
    });

    render(<TwoFactorManager />);
    await screen.findByText(/could not load global 2FA setting/i);
    expect(screen.queryByText("Enabled")).not.toBeInTheDocument();
    const toggle = screen.getByRole("switch");
    expect(toggle).toBeDisabled();
  });

  it("ActiveSessionsManager renders error state with retry when query fails", async () => {
    const refetch = vi.fn();
    mocks.useAdminSessions.mockReturnValue({
      data: [],
      isLoading: false,
      error: new Error("Boom"),
      refetch,
    });
    mocks.useAdminSessionStats.mockReturnValue({
      data: null,
      isLoading: false,
      refetch: vi.fn(),
    });

    render(<ActiveSessionsManager />);
    expect(
      screen.getByText("Failed to Load Active Sessions"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No Active Sessions")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("AdminSettings shows load error banner and disables saving when fetch fails", async () => {
    mocks.searchParams = new URLSearchParams("tab=features");
    mocks.get.mockRejectedValue(new Error("Settings API down"));

    render(<AdminSettings />);
    await screen.findByText("Failed to load current settings");
    expect(
      screen.getByRole("button", { name: /Save Settings/i }),
    ).toBeDisabled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("SubscriptionPlansManager fetches includeInactive, handles bad JSON features, and submits isActive", async () => {
    mocks.get.mockResolvedValue({
      data: {
        success: true,
        data: [
          {
            id: "plan-1",
            name: "Inactive Plan",
            price: 199,
            period: "/month",
            features: "{bad-json",
            isActive: false,
          },
        ],
      },
    });
    mocks.put.mockResolvedValue({ data: { success: true } });

    render(<SubscriptionPlansManager />);
    await screen.findByText("Inactive Plan");
    expect(mocks.get).toHaveBeenCalledWith("/admin/subscription-plans", {
      params: { includeInactive: true },
    });
    expect(screen.getByText("Inactive")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Edit/i }));
    const activeCheckbox = screen.getByLabelText("Active");
    expect(activeCheckbox).not.toBeChecked();
    fireEvent.click(activeCheckbox);
    fireEvent.click(screen.getByRole("button", { name: /Update/i }));

    await waitFor(() => {
      expect(mocks.put).toHaveBeenCalledWith(
        "/admin/subscription-plans/plan-1",
        expect.objectContaining({ isActive: true }),
      );
    });
  });

  it("PaymentsManager avoids duplicate mount fetch and shows Refund for partially_refunded", async () => {
    mocks.getPaymentStats.mockResolvedValue({
      data: { success: true, data: { total_revenue: 100, successful: 1 } },
    });
    mocks.getTransactions.mockResolvedValue({
      data: {
        success: true,
        data: [
          {
            id: "t1",
            userName: "Asha",
            amount: 100,
            currency: "INR",
            status: "partially_refunded",
            createdAt: new Date().toISOString(),
          },
        ],
        total: 1,
        totalPages: 1,
      },
    });

    render(<PaymentsManager />);
    await screen.findByText("partially_refunded");
    expect(mocks.getTransactions).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Refund/i })).toBeInTheDocument();
  });

  it("ModerationManager displays — instead of 100% when stats.total is 0", async () => {
    mocks.get.mockResolvedValue({ data: { success: true, data: [] } });
    mocks.getModerationDoubts.mockResolvedValue({
      data: { success: true, data: [], total: 0, totalPages: 1 },
    });
    mocks.getModerationStats.mockResolvedValue({
      data: {
        success: true,
        data: { total: 0, open: 0, resolved: 0, flagged: 0, hidden: 0 },
      },
    });

    render(<ModerationManager />);
    await waitFor(() => {
      expect(mocks.getModerationStats).toHaveBeenCalled();
    });
    expect(screen.queryByText("100%")).not.toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("UsersManager surfaces refresh failure instead of success toast", async () => {
    mocks.get.mockRejectedValue(new Error("Users failed"));
    render(<UsersManager />);

    await screen.findByText(/Users failed/);
    fireEvent.click(screen.getByRole("button", { name: /Refresh/i }));

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Failed to refresh users",
        expect.anything(),
      );
    });
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("EnrollmentsManager surfaces initial load error with retry", async () => {
    mocks.get.mockRejectedValue(new Error("Enrollments unavailable"));
    render(<EnrollmentsManager />);

    await screen.findByText("Failed to load enrollments");
    expect(screen.getByText("Enrollments unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
  });

  it("ResultsManager shows truncation notice when totalPages exceeds 10", async () => {
    mocks.getResults.mockImplementation(({ page }) =>
      Promise.resolve({
        data: {
          success: true,
          data: [
            {
              id: `r-${page}`,
              userName: `User ${page}`,
              testName: "Mock Test",
              score: 10,
              totalMarks: 20,
              percentage: 50,
            },
          ],
          pagination: { totalPages: 12, total: 6000 },
        },
      }),
    );

    render(<ResultsManager />);
    await screen.findByText(/10-page \/ 5,000-row limit reached/i);
  });
});
