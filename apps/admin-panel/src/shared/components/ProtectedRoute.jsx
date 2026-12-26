import { useState, useEffect } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../providers/AuthContext";
import {
  getResourceFromPath,
  hasPermission,
  hasScopedApiPermission,
  scopedAdminPageResource,
} from "../lib/rbac";
import { AdminWorkspaceSkeleton } from "./common/LoadingSkeleton";

function Forbidden({
  message = "You do not have permission to view this admin section.",
}) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-lg border border-gray-100 p-8 text-center">
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-red-50 flex items-center justify-center">
          <svg
            className="w-8 h-8 text-red-500"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 9v2m0 4h.01M4.93 19h14.14a2 2 0 001.74-2.99l-7.07-12.14a2 2 0 00-3.48 0L3.19 16.01A2 2 0 004.93 19z"
            />
          </svg>
        </div>
        <h1 className="text-2xl font-bold text-gray-900 mb-2">Access Denied</h1>
        <p className="text-gray-600 mb-6">{message}</p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <button
            onClick={async () => {
              try {
                await logout();
              } finally {
                navigate("/login", { replace: true });
              }
            }}
            className="px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-semibold text-sm hover:bg-indigo-700 transition-colors shadow-sm"
            aria-label="Sign in with admin account"
          >
            Sign in with Admin Account
          </button>
        </div>
      </div>
    </div>
  );
}

function ProtectedRoute({
  children,
  adminOnly = false,
  requireAnyPermission,
  requireAllPermissions,
}) {
  const { user, loading, authResolved, logout } = useAuth();
  const location = useLocation();
  const [authTimedOut, setAuthTimedOut] = useState(false);

  // 10s auth timeout: if the auth check hangs (backend down), offer retry +
  // logout instead of an infinite spinner.
  useEffect(() => {
    if (loading || !authResolved) {
      const t = setTimeout(() => setAuthTimedOut(true), 10000);
      setAuthTimedOut(false);
      return () => clearTimeout(t);
    }
    setAuthTimedOut(false);
    return undefined;
  }, [loading, authResolved]);

  if (loading || !authResolved) {
    return (
      <AdminWorkspaceSkeleton
        label="Checking authentication..."
        banner={
          authTimedOut ? (
            <div className="bg-white dark:bg-gray-900 border border-amber-200 dark:border-amber-800/80 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">
                  Authentication check is taking longer than expected
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Retry loading your session or sign in again.
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  onClick={() => window.location.reload()}
                  className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700"
                >
                  Retry
                </button>
                <button
                  onClick={async () => {
                    try {
                      await logout();
                    } finally {
                      window.location.href = "/login";
                    }
                  }}
                  className="px-4 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                >
                  Log out
                </button>
              </div>
            </div>
          ) : null
        }
      />
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Check admin role
  const isAdminRole = user.role === "admin" || user.isAdmin === true;
  if (adminOnly && !isAdminRole) {
    return <Forbidden />;
  }

  // Deny-by-default: empty permission arrays grant nothing.
  // Only the wildcard "*" permission bypasses checks.
  // role === "admin" or isAdmin === true with NO loaded perms => NOT elevated,
  // so the resource/permission checks below deny (render <Forbidden />).
  const userPerms = Array.isArray(user.permissions) ? user.permissions : [];

  const isSuper = userPerms.includes("*");

  const checkPerm = (requiredPerm) =>
    hasPermission(userPerms, requiredPerm, isSuper);

  if (adminOnly && !isSuper) {
    const resource = getResourceFromPath(location.pathname);
    const scopedResource = scopedAdminPageResource(location.pathname);
    if (
      scopedResource &&
      !hasScopedApiPermission(userPerms, scopedResource, "view")
    ) {
      return (
        <Forbidden
          message={
            scopedResource === "stage2"
              ? "Adaptive Exams Studio requires an existing content or Stage2 read permission."
              : "Moderation requires an existing moderation read permission."
          }
        />
      );
    }

    // Align with AdminLayout canViewItem: view/read/create/edit/write/
    // manage/* all count as view-equivalent for section gating.
    const hasAccess =
      Boolean(scopedResource) ||
      checkPerm(`${resource}:view`) ||
      checkPerm(`${resource}:read`) ||
      checkPerm(`${resource}:create`) ||
      checkPerm(`${resource}:edit`) ||
      checkPerm(`${resource}:write`) ||
      checkPerm(`${resource}:manage`) ||
      checkPerm(`${resource}:*`) ||
      (resource === "content" && checkPerm("content:read"));
    if (!hasAccess) {
      return (
        <Forbidden message="You do not have permission to view this admin section." />
      );
    }
  }

  // Check fine-grained permissions (accepts requireAnyPermission or requireAllPermissions).
  if (requireAnyPermission && !isSuper) {
    const required = Array.isArray(requireAnyPermission)
      ? requireAnyPermission
      : [requireAnyPermission];
    const hasAny = required.some((p) => checkPerm(p));
    if (!hasAny) {
      return <Forbidden />;
    }
  }
  if (requireAllPermissions && !isSuper) {
    const required = Array.isArray(requireAllPermissions)
      ? requireAllPermissions
      : [requireAllPermissions];
    const hasAll = required.every((p) => checkPerm(p));
    if (!hasAll) {
      return <Forbidden />;
    }
  }

  return children;
}

export { Forbidden };
export default ProtectedRoute;
