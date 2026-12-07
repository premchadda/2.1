import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";

/**
 * Resolve the permissions exposed to an administrator at login.
 *
 * Explicit RBAC assignments are the only source of admin permissions. There is
 * deliberately no implicit "full access" tier for administrators without a
 * role: an unassigned admin gets nothing, exactly like the server-side RBAC
 * middleware (loadAdminPermissions) which fails closed for the same account.
 * Wildcard ("*") assignments are preserved for superadmin roles.
 *
 * @param {object|null} user authenticated user
 * @returns {Promise<string[]>} permission names
 */
export const resolveUserPermissions = async (user) => {
  if (!user) return [];
  const isAdminUser = Boolean(
    user.role === "admin" || user.isAdmin || user.is_admin,
  );
  if (!isAdminUser) return [];

  try {
    const { rows } = await dbHelpers.pool.query(
      `SELECT DISTINCT p.name
       FROM user_roles ur
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id
       WHERE ur.user_id = $1`,
      [user.id],
    );
    return rows.map((row) => row.name).filter(Boolean);
  } catch {
    // Fail closed: a lookup failure must never grant a default permission tier.
    return [];
  }
};
