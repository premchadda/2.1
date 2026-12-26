import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import Settings from "../pages/dashboard/Settings.jsx";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const dataMocks = vi.hoisted(() => ({
  getPublicStats: vi.fn(),
  twoFactorStatus: vi.fn(),
  twoFactorEnroll: vi.fn(),
  twoFactorVerify: vi.fn(),
  twoFactorRegenerateBackupCodes: vi.fn(),
  twoFactorDisable: vi.fn(),
  getSessions: vi.fn(),
}));

vi.mock("../shared/lib/dataService", () => ({
  getPublicStats: dataMocks.getPublicStats,
  authAPI: {
    twoFactorStatus: dataMocks.twoFactorStatus,
    twoFactorEnroll: dataMocks.twoFactorEnroll,
    twoFactorVerify: dataMocks.twoFactorVerify,
    twoFactorRegenerateBackupCodes: dataMocks.twoFactorRegenerateBackupCodes,
    twoFactorDisable: dataMocks.twoFactorDisable,
  },
  userAPI: {
    getSessions: dataMocks.getSessions,
    revokeSession: vi.fn(),
    updateProfile: vi.fn(),
    getProfile: vi.fn(),
    getAttempts: vi.fn(),
    getAnalytics: vi.fn(),
    deleteAccount: vi.fn(),
  },
}));

const mockUser = vi.hoisted(() => ({
  id: 1,
  name: "Student",
  email: "student@example.com",
}));
const mockRefreshUser = vi.hoisted(() => vi.fn());
const mockLogout = vi.hoisted(() => vi.fn());

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({
    user: mockUser,
    refreshUser: mockRefreshUser,
    logout: mockLogout,
  }),
}));

vi.mock("../shared/context/ThemeContext", () => ({
  useTheme: () => ({
    isDarkMode: false,
    toggleDarkMode: vi.fn(),
  }),
}));

vi.mock("@trstprep/shared-hooks", () => ({
  useProPass: () => ({ isPro: false }),
}));

vi.mock("../shared/components/common/ConfirmModal", () => ({
  useConfirm: () => ({
    confirm: vi.fn().mockResolvedValue(true),
    ConfirmDialog: null,
  }),
}));

const renderSettingsSecurity = () =>
  render(
    <HelmetProvider>
      <MemoryRouter
        initialEntries={["/settings?tab=security"]}
        future={ROUTER_FUTURE_FLAGS}
      >
        <Settings />
      </MemoryRouter>
    </HelmetProvider>,
  );

describe("Settings 2FA security fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dataMocks.getPublicStats.mockResolvedValue({
      mockTests: 10,
      activeLearners: 100,
    });
    dataMocks.getSessions.mockResolvedValue({
      data: { data: [] },
    });
  });

  it("never sends otpauthUri to api.qrserver.com during 2FA enrollment", async () => {
    dataMocks.twoFactorStatus.mockResolvedValue({
      data: { data: { enabled: false, globalEnabled: true } },
    });
    dataMocks.twoFactorEnroll.mockResolvedValue({
      data: {
        data: {
          secret: "JBSWY3DPEHPK3PXP",
          otpauthUri:
            "otpauth://totp/Trstprep:student@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Trstprep",
          backupCodes: ["CODE-1111", "CODE-2222"],
        },
      },
    });

    const { container } = renderSettingsSecurity();
    const enrollBtn = await screen.findByRole("button", {
      name: /Enable Two-Factor for my account/i,
    });
    fireEvent.click(enrollBtn);

    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open in authenticator app/i }),
    ).toHaveAttribute("href", expect.stringContaining("otpauth://totp/"));
    expect(
      screen.getByRole("button", { name: /Copy otpauth URI/i }),
    ).toBeInTheDocument();

    expect(
      await screen.findByAltText(
        "Two-factor authentication QR code",
        undefined,
        { timeout: 3000 },
      ),
    ).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));
    const images = Array.from(container.querySelectorAll("img"));
    expect(
      images.some((img) =>
        (img.getAttribute("src") || "").includes("qrserver.com"),
      ),
    ).toBe(false);
  });

  it("displays regenerated backup codes for already-enabled users", async () => {
    dataMocks.twoFactorStatus.mockResolvedValue({
      data: { data: { enabled: true, globalEnabled: true } },
    });
    dataMocks.twoFactorRegenerateBackupCodes.mockResolvedValue({
      data: {
        data: {
          backupCodes: ["NEW1-AAAA", "NEW2-BBBB", "NEW3-CCCC"],
        },
      },
    });

    renderSettingsSecurity();
    const regenBtn = await screen.findByRole("button", {
      name: /Regenerate backup codes/i,
    });
    fireEvent.click(regenBtn);

    await waitFor(() =>
      expect(dataMocks.twoFactorRegenerateBackupCodes).toHaveBeenCalledTimes(1),
    );
    expect(await screen.findByText("NEW1-AAAA")).toBeInTheDocument();
    expect(screen.getByText("NEW2-BBBB")).toBeInTheDocument();
    expect(screen.getByText("NEW3-CCCC")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Copy all/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Download \.txt/i }),
    ).toBeInTheDocument();
  });
});
