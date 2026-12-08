import {
  setCsrfToken,
  clearCsrfToken,
  clearLegacyAuthStorage,
} from "@trstprep/shared-config";

export const ADMIN_USER_CACHE_KEY = "trstprep_admin_user_profile";
export const ADMIN_SESSION_HINT_KEY = "trstprep_admin_has_session";

export const getInitialUser = () => {
  try {
    const sessionCached = sessionStorage.getItem(ADMIN_USER_CACHE_KEY);
    if (sessionCached) return JSON.parse(sessionCached);
    const localCached = localStorage.getItem(ADMIN_USER_CACHE_KEY);
    if (localCached) return JSON.parse(localCached);
    return null;
  } catch {
    return null;
  }
};

export const saveUserCache = (frontendUser, rememberMe = false) => {
  // Session-only cache: never create new localStorage entries (XSS +
  // stale-identity risk). localStorage reads in getInitialUser remain as a
  // legacy migration path only.
  void rememberMe;
  try {
    if (!frontendUser) {
      sessionStorage.removeItem(ADMIN_USER_CACHE_KEY);
      localStorage.removeItem(ADMIN_USER_CACHE_KEY);
      return;
    }
    sessionStorage.setItem(ADMIN_USER_CACHE_KEY, JSON.stringify(frontendUser));
    localStorage.removeItem(ADMIN_USER_CACHE_KEY);
  } catch {
    // storage may throw in private mode
  }
};

// The admin profile is session-only, but remembered HttpOnly cookies
// can outlive the tab. Keep a non-secret hint so an expired access cookie
// can still trigger refresh after the browser restarts.
function rememberSessionHint(rememberMe) {
  for (const store of ["sessionStorage", "localStorage"]) {
    try {
      const storage = globalThis[store];
      if ((store === "localStorage") === rememberMe) {
        storage?.setItem(ADMIN_SESSION_HINT_KEY, "1");
      } else {
        storage?.removeItem(ADMIN_SESSION_HINT_KEY);
      }
    } catch {}
  }
}

export const applyAuthSession = ({ csrfToken, rememberMe } = {}) => {
  clearLegacyAuthStorage();
  if (typeof rememberMe === "boolean") rememberSessionHint(rememberMe);
  if (csrfToken) setCsrfToken(csrfToken);
};

export const saveAuthTokens = applyAuthSession;

export const clearAuthTokens = () => {
  clearLegacyAuthStorage();
  clearCsrfToken();
  for (const store of ["sessionStorage", "localStorage"]) {
    try {
      globalThis[store]?.removeItem(ADMIN_SESSION_HINT_KEY);
    } catch {}
  }
  saveUserCache(null);
};
