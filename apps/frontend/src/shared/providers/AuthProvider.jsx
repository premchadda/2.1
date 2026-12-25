import { publishNotificationChange } from "../utils/notificationState.js";
/**
 * AuthProvider - Authentication State Management Provider Component
 *
 * SECURITY UPDATE (Issue #21, #42): httpOnly Cookie Authentication
 * ---------------------------------------------------------------
 * Token storage has been migrated from localStorage to httpOnly cookies.
 * Body tokens (access + refresh) are stored in sessionStorage as a
 * cross-origin fallback when SameSite=None cookies are blocked.
 *
 * SECURITY BENEFITS:
 * - httpOnly cookies cannot be accessed by JavaScript (XSS protection)
 * - secure flag ensures HTTPS-only transmission
 * - sameSite='none' allows cross-origin Vercel ↔ Render requests
 */

import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useContext,
} from "react";
import { QueryClientContext } from "@tanstack/react-query";
import api from "../lib/api";
import {
  setSessionActive,
  invalidateGetFlights,
  apiClient,
  getErrorMessage,
  getErrorStatus,
} from "../lib/apiClient";
import { clearDashboardCache } from "../lib/dashboardCache";
import { clearCache as clearDataServiceCache } from "../lib/dataService";
import { mapUserToFrontend } from "../types";
import { useWebSocket } from "../hooks/useWebSocket";
import { PUBLIC_SETTINGS_QUERY_KEY } from "../hooks/usePublicSettings";
import { toast } from "react-hot-toast";
import { getCsrfToken, logger } from "@trstprep/shared-config";
import { AuthContext } from "./AuthContextCore";
import {
  USER_CACHE_KEY,
  SESSION_HINT_KEY,
  getInitialUser,
  getInitialSessionHint,
  markSessionHint,
  clearSessionHint,
  prefersPersistentStorage,
  saveUserCache,
  applyAuthSession,
  clearAuthTokens,
  EXPLICIT_SIGNOUT_KEY,
  markExplicitSignOut,
  clearExplicitSignOut,
  hasExplicitSignOut,
} from "./authSession";

export function AuthProvider({ children }) {
  // main.jsx nests AuthProvider INSIDE <QueryClientProvider>, so this resolves
  // in the real app. Tests that render AuthProvider standalone have no provider
  // — useContext returns undefined there (unlike useQueryClient(), which
  // throws), so the purge degrades to a no-op instead of crashing auth.
  const queryClient = useContext(QueryClientContext);

  const initialCachedUser = hasExplicitSignOut() ? null : getInitialUser();
  const [user, setUser] = useState(initialCachedUser);
  // A cached user is only an optimistic hint; protected routes must wait for
  // the authoritative /api/auth/me validation before rendering.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [sessionCheckFailed, setSessionCheckFailed] = useState(false);
  const [sessionCheckRun, setSessionCheckRun] = useState(0);
  const authSequenceRef = useRef(0);
  const currentSessionIdRef = useRef(null);

  // Synchronous, first-paint answer to "is this visitor (probably) logged in?".
  // Read from storage BEFORE any network call so the router can send a
  // returning user straight to /dashboard instead of flashing the public
  // homepage. It is a hint only — /api/auth/me remains authoritative.
  const [hasSessionHint, setHasSessionHint] = useState(getInitialSessionHint);
  const [logoutStatus, setLogoutStatus] = useState(
    hasExplicitSignOut() ? "local_signout" : "none",
  );

  // Keep the hint in sync with the real outcome in one place:
  //  - any authenticated user  -> marker written (instant fast-path next visit)
  //  - resolved with no user   -> marker cleared (logged out / dead session),
  //                               so a signed-out visitor sees the public page
  //                               at "/" instead of being bounced to /login.
  // Because this derives from (user, authResolved) it also covers every current
  // and future logout path (refresh 401, /me 401, global `unauthorized`, socket
  // session revocation, explicit logout) without touching each call site.
  useEffect(() => {
    if (user) {
      markSessionHint();
      setHasSessionHint(true);
    } else if (authResolved) {
      clearSessionHint();
      setHasSessionHint(false);
    }
  }, [user, authResolved]);

  /**
   * Purge every cross-account cache at a session boundary (logout, fatal 401,
   * and immediately after a successful login).
   *
   * WHY THIS IS CRITICAL
   * --------------------
   * A large share of query keys carry NO user dimension — e.g.
   *   ["intelligence-performance", timeframe]      PerformanceInsights.jsx
   *   ["intelligence-weak-topics"], ["user-streak"], ["user-attempts"]
   *   ["practice-dashboard"], ["practice-mistakes"], ["practice-vault-items"]
   *   ["my-study-groups"], ["live-test-leaderboard", id]
   * The QueryClient keeps entries for `gcTime` (30 min) and serves them
   * without a network request. So user A logging out and user B logging in on
   * the same tab made B see A's accuracy stats, weak topics, study streak and
   * personal recommendations — with zero requests hitting the server, and no
   * way for B to detect it.
   *
   * The service worker compounds this: it registers a NetworkFirst cache named
   * "api-user-state-v2" over /api/users/profile, /api/users/dashboard,
   * /api/notifications and /api/attempted-tests for 2h. Workbox keys purely by
   * URL (no cookie/session dimension) and NOTHING purged it on logout, so on a
   * shared device user B could be served user A's cached profile/notifications
   * whenever the network was slow.
   */
  const purgeUserCaches = useCallback(
    async (keepGuestPublicSettings = false) => {
      // 1) React Query cache + module-level DataService cache — prevent cross-account leaks.
      try {
        invalidateGetFlights();
        clearDataServiceCache();
      } catch {
        // never block logout on a cache failure
      }
      try {
        if (keepGuestPublicSettings) {
          // This route returns identical site-wide data for every caller. Only a
          // confirmed anonymous boot can retain its in-flight settings query.
          queryClient?.removeQueries({
            predicate: ({ queryKey }) =>
              queryKey.length !== 1 ||
              queryKey[0] !== PUBLIC_SETTINGS_QUERY_KEY[0],
          });
          queryClient?.getMutationCache().clear();
        } else {
          queryClient?.clear();
        }
      } catch {
        // never block logout on a cache failure
      }

      // 2) Service-worker Cache Storage entries for authenticated user state.
      try {
        if (typeof caches !== "undefined") {
          const keys = await caches.keys();
          await Promise.all(
            keys
              .filter((k) => k.startsWith("api-user-state"))
              .map((k) => caches.delete(k)),
          );
        }
      } catch {
        // best effort — never block logout
      }
    },
    [queryClient],
  );

  /**
   * Drop the shared apiClient's retained rotated bearer + in-flight refresh
   * state. ONLY ever call at a genuine session boundary (logout / 401 /
   * account switch) — on a route change it would kill legitimate requests.
   *
   * The backend prefers the `Authorization` header over the httpOnly cookie
   * (apps/backend/src/middleware/auth.middleware.js:457-463), so a bearer
   * retained from a previously logged-out account outranks the newly signed-in
   * account's cookie — a cross-account stale-token leak.
   */
  const resetClientAuthState = useCallback(() => {
    try {
      apiClient?.resetAuthState?.();
    } catch {
      // best effort — a failed reset must never block logout
    }
  }, []);

  /**
   * Canonical session-boundary teardown. Every path that establishes a NEW
   * session (password login, Google OAuth, 2FA completion, signup) or ends one
   * (logout, 401, server-side revocation) must run this, otherwise the previous
   * account's React Query cache (30 min gcTime) and the service-worker
   * `api-user-state-v2` entries stay visible to the next user.
   *
   * 2FA matters most: `login()` returns early with `requires2FA: true` BEFORE it
   * can purge, so without this a 2FA login completed with no purge at all.
   *
   * No-op-safe and never throws — a cache or storage failure must not block a
   * login or a logout.
   */
  const endSession = useCallback(async () => {
    clearExplicitSignOut();
    setLogoutStatus("none");
    try {
      await purgeUserCaches();
    } catch {
      // never block a session boundary on a cache failure
    }
    try {
      resetClientAuthState();
    } catch {
      // best effort — a failed reset must never block the boundary
    }
    try {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("trstprep:data-invalidated"));
      }
    } catch {
      // event dispatch is advisory only
    }
  }, [purgeUserCaches, resetClientAuthState]);

  /**
   * Tear down a DEAD session (fatal 401/419, cross-tab sign-out). Unlike
   * endSession() this also drops the tokens and the cached
   * profile, so it is only ever used when the session is already gone — never
   * right after a login.
   *
   * Centralizing it here guarantees every fatal-401 path clears the same
   * state: the retained bearer, Web Storage tokens, the cached user, the React
   * Query cache and the service-worker user-state entries. Leaving any one of
   * them behind lets the next user on a shared browser see the previous
   * account's profile/dashboard/notifications when offline or on a slow
   * network.
   */
  const teardownSession = useCallback(
    async (keepGuestPublicSettings = false) => {
      resetClientAuthState();
      clearAuthTokens();
      setHasSessionHint(false);
      saveUserCache(null);
      setUser(null);
      await purgeUserCaches(keepGuestPublicSettings);
    },
    [purgeUserCaches, resetClientAuthState],
  );

  const refreshToken = useCallback(async () => {
    try {
      const response = await api.post("/api/auth/refresh", {});
      applyAuthSession({ csrfToken: response.data?.data?.csrfToken });
      // A successful rotation proves the session is alive — restore the
      // first-paint marker so the next visit can skip the login round-trip.
      markSessionHint();
      return { success: true };
    } catch (err) {
      logger.error("Token refresh failed:", err);
      const status = getErrorStatus(err) ?? err?.status;
      if (status === 401 || status === 419) {
        teardownSession();
        return { success: false, error: "Session expired" };
      }
      return { success: false, error: "Service temporarily unavailable" };
    }
  }, [teardownSession]);

  const retrySessionCheck = useCallback(() => {
    setSessionCheckFailed(false);
    setLoading(true);
    setSessionCheckRun((run) => run + 1);
  }, []);

  // Leave credentials intact when the server cannot validate a session.
  useEffect(() => {
    const controller = new AbortController();
    let retryTimer;
    const sequenceAtStart = authSequenceRef.current;
    const isGuestBootstrap = sessionCheckRun === 0 && !getInitialSessionHint();
    const isCurrent = () =>
      !controller.signal.aborted && authSequenceRef.current === sequenceAtStart;

    const checkAuth = async (attempt = 0) => {
      if (!isCurrent()) return;
      if (hasExplicitSignOut()) {
        clearAuthTokens();
        setHasSessionHint(false);
        resetClientAuthState();
        setUser(null);
        saveUserCache(null);
        setLoading(false);
        setAuthResolved(true);
        setLogoutStatus("local_signout");
        return;
      }
      try {
        const { data } = await api.get("/api/auth/me", {
          signal: controller.signal,
        });
        if (!isCurrent()) return;
        const userData = data?.data;
        if (
          data?.success !== true ||
          (userData !== null && !(userData?.id ?? userData?._id))
        ) {
          throw new Error("Session endpoint returned an unexpected response");
        }
        if (userData) {
          const frontendUser = mapUserToFrontend(userData);
          setUser(frontendUser);
          saveUserCache(frontendUser, prefersPersistentStorage());
        } else {
          teardownSession(isGuestBootstrap && !getInitialSessionHint());
        }
        setLoading(false);
        setAuthResolved(true);
      } catch (err) {
        if (!isCurrent()) return;
        const status = getErrorStatus(err) ?? err?.status ?? err?.statusCode;
        const isAuthError =
          err?.name === "AuthenticationError" ||
          err?.code === "AUTHENTICATION_ERROR" ||
          status === 401 ||
          status === 419;
        const transient =
          !isAuthError &&
          (status == null || status === 0 || status === 429 || status >= 500);
        if (transient && attempt < 2) {
          retryTimer = setTimeout(
            () => checkAuth(attempt + 1),
            1000 * (attempt + 1),
          );
          return;
        }
        if (isAuthError) {
          teardownSession(isGuestBootstrap && !getInitialSessionHint());
          setAuthResolved(true);
        } else {
          setSessionCheckFailed(true);
        }
        setLoading(false);
      }
    };

    checkAuth();
    return () => {
      clearTimeout(retryTimer);
      controller.abort();
    };
  }, [resetClientAuthState, teardownSession, sessionCheckRun]);

  useEffect(() => {
    const handleUnauthorized = () => {
      authSequenceRef.current++;
      const wasLoggedIn = Boolean(user || getInitialUser());
      // A 401 is a session boundary: forget the retained rotated bearer (it
      // would outrank the next account's httpOnly cookie), the tokens and the
      // cached profile, and purge anything cached under a user-less query key
      // that belongs to the account that just died.
      teardownSession();
      if (wasLoggedIn) {
        toast.error("Your session has expired. Please sign in again.", {
          id: "session-expired-toast",
        });
      }
    };

    window.addEventListener("unauthorized", handleUnauthorized);
    return () => window.removeEventListener("unauthorized", handleUnauthorized);
  }, [user, teardownSession]);

  // SEC-API-08: Cross-tab logout synchronization via storage event listener
  useEffect(() => {
    const handleStorageChange = (e) => {
      if (
        (e.key === SESSION_HINT_KEY && e.newValue === null) ||
        (e.key === EXPLICIT_SIGNOUT_KEY && e.newValue === "1") ||
        (e.key === USER_CACHE_KEY && e.newValue === null)
      ) {
        // Sibling tab logged out — purge state immediately
        authSequenceRef.current++;
        teardownSession();
        setAuthResolved(true);
        setLoading(false);
        setLogoutStatus(
          e.key === EXPLICIT_SIGNOUT_KEY
            ? "server_revocation_failed"
            : "local_signout",
        );
      }
    };
    window.addEventListener("storage", handleStorageChange);
    return () => window.removeEventListener("storage", handleStorageChange);
  }, [teardownSession]);

  useEffect(() => {
    setSessionActive(authResolved && Boolean(user));
  }, [user, authResolved]);

  const fetchCurrentUser = useCallback(async () => {
    const sequenceAtStart = authSequenceRef.current;
    try {
      const response = await api.get("/api/auth/me");
      if (authSequenceRef.current !== sequenceAtStart) {
        return { success: false, stale: true };
      }
      const userData = response.data.data;
      const frontendUser = mapUserToFrontend(userData);
      setUser(frontendUser);
      saveUserCache(frontendUser, prefersPersistentStorage());
      return { success: true, user: frontendUser };
    } catch (err) {
      logger.error("Fetch current user failed:", err);
      return { success: false, error: err.message };
    }
  }, []);

  const login = async (
    email,
    password,
    rememberMe = false,
    botContext = {},
  ) => {
    setError(null);
    setLoading(true);
    authSequenceRef.current++;
    try {
      const response = await api.post("/api/auth/login", {
        email,
        password,
        rememberMe,
        ...botContext,
      });
      if (response.data.requires2FA) {
        setLoading(false);
        return {
          success: false,
          requires2FA: true,
          tempToken: response.data.data?.tempToken,
        };
      }
      const {
        user: userData,
        csrfToken: newCsrfToken,
        sessionId: serverSessionId,
      } = response.data.data || {};
      if (serverSessionId) currentSessionIdRef.current = serverSessionId;
      applyAuthSession({
        csrfToken: newCsrfToken,
        rememberMe,
      });
      clearExplicitSignOut();
      const frontendUser = mapUserToFrontend(userData);
      // A successful login is a session boundary. Purge BEFORE committing
      // authenticated state so the previous account's warmed cache (and the
      // service worker's user-state entries) can never be served to this one.
      clearDashboardCache();
      await endSession();
      setUser(frontendUser);
      saveUserCache(frontendUser, rememberMe);
      setAuthResolved(true);
      return {
        success: true,
        user: frontendUser,
        previousSession: response.data?.data?.previousSession || false,
        otherSessions: response.data?.data?.otherSessions || [],
      };
    } catch (err) {
      logger.error("Login failed:", err);
      const message = getErrorMessage(err) || err.message || "Login failed";
      setError(message);
      return { success: false, error: message };
    } finally {
      setLoading(false);
    }
  };

  const googleLogin = async (credential, rememberMe = true) => {
    setError(null);
    setLoading(true);
    authSequenceRef.current++;
    try {
      const response = await api.post("/api/auth/google", {
        credential,
        rememberMe,
      });
      const { user: userData, csrfToken: newCsrfToken } = response.data.data;
      applyAuthSession({
        csrfToken: newCsrfToken,
        rememberMe,
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const frontendUser = mapUserToFrontend(userData);
      // Session boundary — OAuth establishes a session without ever touching
      // login(), so purge before committing user or the previous account's cache leaks.
      clearDashboardCache();
      await endSession();
      setUser(frontendUser);
      saveUserCache(frontendUser, rememberMe);
      setAuthResolved(true);
      return { success: true, user: frontendUser };
    } catch (err) {
      logger.error("Google Login failed:", err);
      const message =
        getErrorMessage(err) || err.message || "Google Login failed";
      setError(message);
      return { success: false, error: message };
    } finally {
      setLoading(false);
    }
  };

  const verify2FA = async (
    tempToken,
    code,
    isBackupCode = false,
    rememberMe = false,
  ) => {
    setError(null);
    setLoading(true);
    authSequenceRef.current++;
    try {
      const body = { tempToken, rememberMe };
      if (isBackupCode) body.backupCode = code;
      else body.token = code;
      const response = await api.post("/api/auth/login/2fa", body);
      const { user: userData, csrfToken: newCsrfToken } = response.data.data;
      applyAuthSession({
        csrfToken: newCsrfToken,
        rememberMe,
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const frontendUser = mapUserToFrontend(userData);
      // HIGHEST IMPACT: login() bailed out earlier with `requires2FA: true`, so
      // the session boundary is established HERE. Purge before committing user.
      clearDashboardCache();
      await endSession();
      setUser(frontendUser);
      saveUserCache(frontendUser, rememberMe);
      setAuthResolved(true);
      return { success: true, user: frontendUser };
    } catch (err) {
      logger.error("2FA verification failed:", err);
      const message =
        getErrorMessage(err) || err.message || "2FA verification failed";
      setError(message);
      return { success: false, error: message };
    } finally {
      setLoading(false);
    }
  };

  const signup = async (
    name,
    email,
    password,
    mobile = null,
    botContext = {},
  ) => {
    setError(null);
    setLoading(true);
    authSequenceRef.current++;
    try {
      const response = await api.post("/api/auth/register", {
        name,
        email,
        password,
        mobile,
        ...botContext,
      });
      const payload = response.data?.data || {};
      if (payload.registrationAccepted) {
        return {
          success: true,
          registrationAccepted: true,
          message: response.data.message,
        };
      }
      const userData = payload.user;
      if (payload.requiresEmailVerification)
        return {
          success: true,
          requiresVerification: true,
          email: userData?.email || email,
          message:
            payload.message ||
            "Registration successful. Please verify your email.",
        };
      if (userData) {
        applyAuthSession({
          csrfToken: payload.csrfToken,
          rememberMe: false,
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        const frontendUser = mapUserToFrontend(userData);
        // Session boundary — a signup that returns a live session must purge the
        // previous account's caches before committing authenticated state.
        clearDashboardCache();
        await endSession();
        setUser(frontendUser);
        saveUserCache(frontendUser, false);
        setAuthResolved(true);
        return {
          success: true,
          user: frontendUser,
          requiresVerification: false,
        };
      }
      return {
        success: true,
        requiresVerification: true,
        email,
        message: "Registration successful. Please verify your email.",
      };
    } catch (err) {
      logger.error("Signup failed:", err);
      const message =
        getErrorMessage(err) || err.message || "Registration failed";
      setError(message);
      return { success: false, error: message };
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    authSequenceRef.current++;
    // Local sign-out is fully under our control, so it happens FIRST: a hung
    // or unreachable API must never keep the user signed in after an explicit
    // logout. The explicit-sign-out marker also suppresses /me restoration on
    // reload until a later explicit login clears it.
    const csrfToken = getCsrfToken();
    markExplicitSignOut();
    setLogoutStatus("server_revocation_pending");
    clearDashboardCache();
    resetClientAuthState();
    clearAuthTokens();
    setHasSessionHint(false);
    saveUserCache(null);
    setUser(null);
    setError(null);
    setAuthResolved(true);
    await purgeUserCaches();
    if (typeof window !== "undefined")
      window.dispatchEvent(new CustomEvent("trstprep:data-invalidated"));

    // Revoke server-side (cookie + session) with a bounded wait. The CSRF
    // token is passed explicitly because the local store was just cleared.
    let serverRevoked = false;
    try {
      await api.post(
        "/api/auth/logout",
        {},
        {
          timeout: 8000,
          headers: csrfToken ? { "X-CSRF-Token": csrfToken } : {},
        },
      );
      serverRevoked = true;
    } catch (err) {
      logger.error("Logout API call failed:", err);
    }

    if (serverRevoked) {
      clearExplicitSignOut();
      setLogoutStatus("server_revocation_confirmed");
      return {
        success: true,
        localSignout: true,
        serverRevoked: true,
        error: null,
      };
    }

    setLogoutStatus("server_revocation_failed");
    toast("Signed out locally, but server revocation could not be confirmed.", {
      id: "logout-server-failed",
      icon: "⚠️",
    });
    return {
      success: false,
      localSignout: true,
      serverRevoked: false,
      error: "Server logout failed",
    };
  };

  const revokeOtherSessions = async () => {
    try {
      const headers = currentSessionIdRef.current
        ? { "x-session-id": currentSessionIdRef.current }
        : {};
      const response = await api.delete("/api/sessions", { headers });
      return { success: true, data: response.data };
    } catch (err) {
      logger.error("Failed to revoke other sessions:", err);
      return {
        success: false,
        error: getErrorMessage(err) || err.message,
      };
    }
  };

  const updateProfile = async (updates) => {
    if (!user) return { success: false, error: "Not authenticated" };
    try {
      const response = await api.put("/api/users/profile", updates);
      const updatedUser = mapUserToFrontend(response.data?.data);
      setUser(updatedUser);
      saveUserCache(updatedUser, prefersPersistentStorage());
      return { success: true, user: updatedUser };
    } catch (err) {
      const status = getErrorStatus(err) ?? err?.status;
      if (status === 401 || status === 419) {
        // A 401 here means the session died mid-edit: tear it down instead of
        // leaving the previous account's caches for the next user.
        teardownSession();
      }
      return { success: false, error: err.message };
    }
  };

  const isAuthenticated = authResolved && Boolean(user);
  const isAdmin = () => user?.role === "admin";
  const hasProPass = () => {
    if (!user?.isProUser) return false;
    if (user?.proPassExpiry) return new Date(user.proPassExpiry) > new Date();
    return true;
  };

  // The socket uses the same HttpOnly session cookie as browser API calls.
  const { isConnected, socket, on, emit } = useWebSocket(isAuthenticated);
  useEffect(() => {
    if (!socket) return;
    const cleanupNotification = on("notification:new", (data) => {
      // Existing socket notification: refresh the account's actual server badge/list.
      publishNotificationChange(user?.id ?? user?._id, {
        kind: "new",
        source: "socket",
      });
      logger.debug("🔔 New Real-time Notification:", data);
      toast(data.message, {
        icon: data.type === "test:result_ready" ? "✅" : "🔔",
        duration: 5000,
      });
      if (data.type === "user:profile_updated") fetchCurrentUser();
    });
    const cleanupRevocation = on("session:revoked", (data) => {
      if (
        data?.sessionId &&
        currentSessionIdRef.current &&
        data.sessionId === currentSessionIdRef.current
      ) {
        authSequenceRef.current++;
        clearAuthTokens();
        setHasSessionHint(false);
        setUser(null);
        saveUserCache(null);
        // Server-side revocation is a session boundary too — without the purge
        // the revoked account's cached profile/notifications survive logout.
        endSession();
        toast.error("Your session was logged out from another device.", {
          duration: 6000,
          id: "session-revoked-toast",
        });
        window.dispatchEvent(new CustomEvent("trstprep:session-revoked"));
      }
    });
    return () => {
      if (cleanupNotification) cleanupNotification();
      if (cleanupRevocation) cleanupRevocation();
    };
  }, [socket, on, fetchCurrentUser, endSession, user?.id, user?._id]);

  // children is usually an element/array but may be a primitive — normalize
  // primitives into an explicit fragment so the provider always renders nodes.
  const renderedChildren =
    React.isValidElement(children) || Array.isArray(children) ? (
      children
    ) : (
      <React.Fragment>{children}</React.Fragment>
    );

  const value = {
    user,
    loading,
    authResolved,
    sessionCheckFailed,
    retrySessionCheck,
    hasSessionHint,
    error,
    isConnected,
    socket,
    on,
    emit,
    logoutStatus,
    login,
    verify2FA,
    googleLogin,
    signup,
    logout,
    revokeOtherSessions,
    updateProfile,
    isAuthenticated,
    hasProPass,
    isAdmin,
    refreshToken,
    refreshUser: fetchCurrentUser,
    fetchCurrentUser,
    getCsrfToken,
  };
  return (
    <AuthContext.Provider value={value}>
      {renderedChildren}
    </AuthContext.Provider>
  );
}

export default AuthProvider;
