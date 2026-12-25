/**
 * tests/e2e/harness/authFixture.js
 * Ephemeral DB auth/session/RBAC fixtures for E2E tests.
 * Inserts only missing fixture rows (users 1001/1002/2001/2002/9999 + active
 * user_sessions + minimal RBAC roles/permissions) and deletes ONLY the rows
 * created by this run during teardown. Never weakens backend auth middleware.
 */

import {
  TEST_STUDENT_USER,
  TEST_PRO_USER,
  TEST_ADMIN_USER,
  TEST_SUPER_ADMIN_USER,
  TEST_ATTACKER_USER,
} from "../fixtures/authTokens.js";

export function sessionIdForUser(userId) {
  return `e2e-sess-${userId}`;
}

export const FIXTURE_USERS = [
  { ...TEST_STUDENT_USER, is_pro_user: false, permissions: [] },
  { ...TEST_PRO_USER, is_pro_user: true, permissions: [] },
  {
    ...TEST_ADMIN_USER,
    is_pro_user: false,
    roleName: "e2e_fixture_admin",
    permissions: TEST_ADMIN_USER.permissions || ["analytics:read"],
  },
  {
    ...TEST_SUPER_ADMIN_USER,
    is_pro_user: false,
    roleName: "e2e_fixture_super_admin",
    permissions: ["*"],
  },
  { ...TEST_ATTACKER_USER, is_pro_user: false, permissions: [] },
];

const created = {
  userIds: [],
  sessionIds: [],
  roleIds: [],
  permissionIds: [],
  rolePermissions: [], // [roleId, permissionId]
  userRoles: [], // [userId, roleId]
  csrfAuthTokens: [],
};

let installed = false;
let backendDbHelpers = null;
let runWithIdentity = null;
let invalidateAuthCaches = null;
let invalidateAdminPerms = null;
let csrfHelpers = null;

async function loadBackendHelpers() {
  if (backendDbHelpers) return backendDbHelpers;
  const dbMod =
    await import("../../../apps/backend/src/infrastructure/database/postgres-helpers.js");
  backendDbHelpers = dbMod.dbHelpers;
  try {
    const repMod =
      await import("../../../apps/backend/config/database-replicas.js");
    runWithIdentity = repMod.runWithRequestIdentity;
  } catch {
    runWithIdentity = null;
  }
  try {
    const authMod =
      await import("../../../apps/backend/src/middleware/auth.middleware.js");
    invalidateAuthCaches = {
      session: authMod.invalidateSessionCache,
      user: authMod.invalidateUserCache,
    };
  } catch {
    invalidateAuthCaches = null;
  }
  try {
    const permMod =
      await import("../../../apps/backend/src/middleware/admin-permission.middleware.js");
    invalidateAdminPerms = permMod.invalidateAdminPermissionsCache;
  } catch {
    invalidateAdminPerms = null;
  }
  try {
    const csrfMod =
      await import("../../../apps/backend/src/middleware/csrf.middleware.js");
    csrfHelpers = {
      generate: csrfMod.generateCsrfToken,
      store: csrfMod.storeCsrfToken,
      del: csrfMod.deleteCsrfToken,
    };
  } catch {
    csrfHelpers = null;
  }
  return backendDbHelpers;
}

/**
 * Registers a real CSRF token bound to an auth JWT using the backend's own
 * CSRF store, and tracks it for deletion in cleanupAuthFixtures().
 */
export async function registerCsrfForToken(authToken) {
  await loadBackendHelpers();
  if (!csrfHelpers) {
    throw new Error("CSRF middleware helpers unavailable");
  }
  const csrfToken = csrfHelpers.generate();
  const ok = await csrfHelpers.store(authToken, csrfToken);
  if (!ok) {
    throw new Error("Failed to store fixture CSRF token");
  }
  created.csrfAuthTokens.push(authToken);
  return csrfToken;
}

async function clearFixtureCaches() {
  if (invalidateAuthCaches) {
    for (const u of FIXTURE_USERS) {
      await invalidateAuthCaches.session?.(sessionIdForUser(u.id));
      await invalidateAuthCaches.user?.(u.id);
    }
  }
  if (invalidateAdminPerms) {
    for (const u of FIXTURE_USERS) {
      invalidateAdminPerms(u.id);
    }
  }
}

async function runAsFixtureAdmin(fn) {
  if (runWithIdentity) {
    return runWithIdentity(
      { userId: TEST_SUPER_ADMIN_USER.id, isAdmin: true },
      fn,
    );
  }
  return fn();
}

export async function ensureAuthFixtures() {
  if (installed) return;
  const dbHelpers = await loadBackendHelpers();
  const pool = dbHelpers?.pool;
  if (!pool) return;

  try {
    await runAsFixtureAdmin(async () => {
      for (const u of FIXTURE_USERS) {
        const existingUser = await pool.query(
          "SELECT id FROM users WHERE id = $1 LIMIT 1",
          [u.id],
        );
        if (existingUser.rows.length === 0) {
          await pool.query(
            `INSERT INTO users (id, name, email, password, role, is_active, is_email_verified, is_pro_user)
           VALUES ($1, $2, $3, $4, $5, true, true, $6)
           ON CONFLICT (id) DO NOTHING`,
            [
              u.id,
              u.name,
              u.email,
              "!e2e-fixture-no-login!",
              u.role,
              Boolean(u.is_pro_user),
            ],
          );
          created.userIds.push(u.id);
        }

        const sid = sessionIdForUser(u.id);
        const existingSess = await pool.query(
          "SELECT id FROM user_sessions WHERE session_id = $1 LIMIT 1",
          [sid],
        );
        if (existingSess.rows.length === 0) {
          await pool.query(
            `INSERT INTO user_sessions (id, session_id, user_id, is_active, created_at, last_active, last_activity, expires_at)
           VALUES ($1, $1, $2, true, NOW(), NOW(), NOW(), NOW() + INTERVAL '7 days')
           ON CONFLICT (id) DO NOTHING`,
            [sid, u.id],
          );
          created.sessionIds.push(sid);
        }

        if (
          u.roleName &&
          Array.isArray(u.permissions) &&
          u.permissions.length
        ) {
          let roleId;
          const existingRole = await pool.query(
            "SELECT id FROM roles WHERE name = $1 LIMIT 1",
            [u.roleName],
          );
          if (existingRole.rows.length > 0) {
            roleId = existingRole.rows[0].id;
          } else {
            const insRole = await pool.query(
              "INSERT INTO roles (name, description) VALUES ($1, $2) RETURNING id",
              [u.roleName, "Ephemeral E2E test fixture role"],
            );
            roleId = insRole.rows[0].id;
            created.roleIds.push(roleId);
          }

          const existingUR = await pool.query(
            "SELECT 1 FROM user_roles WHERE user_id = $1 AND role_id = $2 LIMIT 1",
            [u.id, roleId],
          );
          if (existingUR.rows.length === 0) {
            await pool.query(
              "INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)",
              [u.id, roleId],
            );
            created.userRoles.push([u.id, roleId]);
          }

          for (const permName of u.permissions) {
            const [resource, action] =
              permName === "*" ? ["*", "*"] : permName.split(":");
            let permId;
            const existingPerm = await pool.query(
              "SELECT id FROM permissions WHERE name = $1 OR (resource = $2 AND action = $3) LIMIT 1",
              [permName, resource || "all", action || "all"],
            );
            if (existingPerm.rows.length > 0) {
              permId = existingPerm.rows[0].id;
            } else {
              const insPerm = await pool.query(
                "INSERT INTO permissions (name, resource, action, description) VALUES ($1, $2, $3, $4) RETURNING id",
                [
                  permName,
                  resource || "all",
                  action || "all",
                  "Ephemeral E2E test fixture permission",
                ],
              );
              permId = insPerm.rows[0].id;
              created.permissionIds.push(permId);
            }

            const existingRP = await pool.query(
              "SELECT 1 FROM role_permissions WHERE role_id = $1 AND permission_id = $2 LIMIT 1",
              [roleId, permId],
            );
            if (existingRP.rows.length === 0) {
              await pool.query(
                "INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)",
                [roleId, permId],
              );
              created.rolePermissions.push([roleId, permId]);
            }
          }
        }
      }
    });

    await clearFixtureCaches();
    installed = true;
  } catch (err) {
    console.warn(
      `[authFixture] Failed to seed ephemeral E2E auth fixtures: ${err.message}`,
    );
    await cleanupAuthFixtures();
    throw err;
  }
}

export async function cleanupAuthFixtures() {
  const pool = backendDbHelpers?.pool;
  if (pool) {
    try {
      await runAsFixtureAdmin(async () => {
        for (const [roleId, permId] of created.rolePermissions.splice(0)) {
          await pool.query(
            "DELETE FROM role_permissions WHERE role_id = $1 AND permission_id = $2",
            [roleId, permId],
          );
        }
        for (const [userId, roleId] of created.userRoles.splice(0)) {
          await pool.query(
            "DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2",
            [userId, roleId],
          );
        }
        if (created.permissionIds.length > 0) {
          await pool.query(
            "DELETE FROM permissions WHERE id = ANY($1::int[])",
            [created.permissionIds.splice(0)],
          );
        }
        if (created.roleIds.length > 0) {
          await pool.query("DELETE FROM roles WHERE id = ANY($1::int[])", [
            created.roleIds.splice(0),
          ]);
        }
        if (created.sessionIds.length > 0) {
          await pool.query(
            "DELETE FROM user_sessions WHERE session_id = ANY($1::text[]) OR id = ANY($1::text[])",
            [created.sessionIds.splice(0)],
          );
        }
        if (created.userIds.length > 0) {
          await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [
            created.userIds.splice(0),
          ]);
        }
      });
      if (csrfHelpers && created.csrfAuthTokens.length > 0) {
        for (const authToken of created.csrfAuthTokens.splice(0)) {
          await csrfHelpers.del(authToken).catch(() => {});
        }
      }
    } catch (err) {
      console.warn(`[authFixture] Cleanup warning: ${err.message}`);
    }
  }
  await clearFixtureCaches();
  installed = false;
}
