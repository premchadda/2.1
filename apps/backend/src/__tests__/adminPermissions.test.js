import { describe, it, expect, beforeEach, jest } from "@jest/globals";

const mockQuery = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { pool: { query: mockQuery } },
  }),
);

const { resolveUserPermissions } =
  await import("../modules/auth/adminPermissions.js");

describe("resolveUserPermissions (admin login payload)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("returns only the explicitly assigned RBAC permissions", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ name: "tests:view" }, { name: "users:edit" }],
    });

    const permissions = await resolveUserPermissions({
      id: 101,
      role: "admin",
      isAdmin: true,
    });

    expect(permissions).toEqual(["tests:view", "users:edit"]);
    expect(permissions).not.toContain("settings:delete");
  });

  it("preserves wildcard superadmin access", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "*" }] });

    await expect(
      resolveUserPermissions({ id: 102, role: "admin", isAdmin: true }),
    ).resolves.toEqual(["*"]);
  });

  it("grants no default tier when the admin has no explicit role", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const permissions = await resolveUserPermissions({
      id: 103,
      role: "admin",
      isAdmin: true,
    });

    expect(permissions).toEqual([]);
    // Regression: the old fallback handed out the full 36-permission tier.
    expect(permissions.length).not.toBe(36);
  });

  it("fails closed to no permissions when the lookup errors", async () => {
    mockQuery.mockRejectedValueOnce(new Error("db unavailable"));

    await expect(
      resolveUserPermissions({ id: 104, role: "admin", isAdmin: true }),
    ).resolves.toEqual([]);
  });

  it("returns nothing for non-admin or missing users", async () => {
    await expect(
      resolveUserPermissions({ id: 105, role: "user" }),
    ).resolves.toEqual([]);
    await expect(resolveUserPermissions(null)).resolves.toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
