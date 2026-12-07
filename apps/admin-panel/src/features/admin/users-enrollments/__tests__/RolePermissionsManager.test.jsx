import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import RolePermissionsManager, {
  canManageRoles,
} from "../RolePermissionsManager.jsx";

const mockUser = vi.fn();
vi.mock("../../../../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: mockUser() }),
}));

const getMock = vi.fn();
vi.mock("../../../../shared/lib/dataService", () => ({
  adminAPI: {
    apiClient: {
      get: (...args) => getMock(...args),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    },
  },
}));

vi.mock("../../../../shared/components/common/ConfirmModal", () => ({
  confirmOnce: vi.fn(),
}));

vi.mock("react-hot-toast", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const ROLES = [
  {
    id: 1,
    name: "content_manager",
    displayName: "Content Manager",
    description: "Manages study content",
    permissions: ["content:view"],
  },
  {
    id: 2,
    name: "superadmin",
    displayName: "Superadmin",
    description: "Full access",
    permissions: ["*"],
    isSystem: true,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockUser.mockReturnValue({
    id: 1,
    role: "admin",
    permissions: ["users:edit"],
  });
  getMock.mockImplementation((url) => {
    if (url === "/admin/roles") {
      return Promise.resolve({ data: { data: ROLES } });
    }
    if (url === "/admin/permissions") {
      return Promise.resolve({ data: { data: [] } });
    }
    return Promise.resolve({ data: { data: [] } });
  });
});

const renderManager = () =>
  render(<RolePermissionsManager activeTab="roles" setActiveTab={vi.fn()} />);

describe("canManageRoles", () => {
  it.each([
    ["users:edit", false],
    ["users:*", false],
    ["users:view", false],
    ["roles:view", false],
    ["roles:edit", true],
    ["roles:create", true],
    ["roles:delete", true],
    ["roles:*", true],
    ["*", true],
  ])("permission %s -> %s", (permission, expected) => {
    expect(canManageRoles({ role: "admin", permissions: [permission] })).toBe(
      expected,
    );
  });

  it("keeps the existing superadmin role grant", () => {
    expect(canManageRoles({ role: "superadmin", permissions: [] })).toBe(true);
  });

  it("denies when the user or permissions are missing", () => {
    expect(canManageRoles(null)).toBe(false);
    expect(canManageRoles({ role: "admin" })).toBe(false);
  });
});

describe("RolePermissionsManager role-management gating", () => {
  it("refuses role management for an admin holding only users:edit", async () => {
    renderManager();

    expect(await screen.findByText("Content Manager")).toBeInTheDocument();
    expect(screen.getByText(/View-only mode/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /new role/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /edit role content manager/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /delete role content manager/i }),
    ).not.toBeInTheDocument();
  });

  it("allows role management for a wildcard permission", async () => {
    mockUser.mockReturnValue({ id: 1, role: "admin", permissions: ["*"] });
    renderManager();

    expect(await screen.findByText("Content Manager")).toBeInTheDocument();
    expect(screen.queryByText(/View-only mode/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /new role/i }));
    expect(screen.getByText("Create New Role")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /edit role content manager/i }),
    );
    expect(screen.getByLabelText("Role name")).toHaveValue("content_manager");
  });

  it("allows role management for an explicit roles:edit permission", async () => {
    mockUser.mockReturnValue({
      id: 1,
      role: "admin",
      permissions: ["roles:edit"],
    });
    renderManager();

    expect(await screen.findByText("Content Manager")).toBeInTheDocument();
    expect(screen.queryByText(/View-only mode/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /new role/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /delete role content manager/i }),
    ).toBeInTheDocument();
  });
});
