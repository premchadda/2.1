import {
  setCsrfToken,
  clearCsrfToken,
  clearLegacyAuthStorage,
} from "@trstprep/shared-config";

export const USER_CACHE_KEY = "trstprep_user_profile";

/**
 * Non-sensitive "this browser had a session" marker.
 *
 * WHY THIS EXISTS
 * ---------------
 * The real credentials live in httpOnly cookies (`token` / `refreshToken`) which
 * JavaScript cannot read. On a *first paint*
 * the app could not tell "logged in" from "anonymous" without waiting for
 * `GET /api/auth/me`. That wait produced the reported
 * loading → public homepage → dashboard flash.
 *
 * The marker stores only the literal "1" — no identity, no token, no expiry —
 * and is written whenever a session is established (login / signup / google /
 * 2FA / refresh / successful /me) and cleared on logout or a fatal 401. It is
 * therefore a *hint*, never an authorisation: every protected route still waits
 * for the authoritative `/api/auth/me` before rendering protected content.
 */
export const SESSION_HINT_KEY = "trstprep_has_session";
export const EXPLICIT_SIGNOUT_KEY = "trstprep_explicit_signout";

export const markExplicitSignOut = () => {
  try {
    sessionStorage.setItem(EXPLICIT_SIGNOUT_KEY, "1");
    localStorage.setItem(EXPLICIT_SIGNOUT_KEY, "1");
  } catch {}
};

export const clearExplicitSignOut = () => {
  try {
    sessionStorage.removeItem(EXPLICIT_SIGNOUT_KEY);
    localStorage.removeItem(EXPLICIT_SIGNOUT_KEY);
  } catch {}
};

export const hasExplicitSignOut = () => {
  try {
    return (
      sessionStorage.getItem(EXPLICIT_SIGNOUT_KEY) === "1" ||
      localStorage.getItem(EXPLICIT_SIGNOUT_KEY) === "1"
    );
  } catch {
    return false;
  }
};

export const markSessionHint = () => {
  try {
    sessionStorage.setItem(SESSION_HINT_KEY, "1");
    localStorage.setItem(SESSION_HINT_KEY, "1");
  } catch {
    // storage may throw in private mode
  }
};

export const clearSessionHint = () => {
  try {
    sessionStorage.removeItem(SESSION_HINT_KEY);
    localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // storage may throw in private mode
  }
};

export const hasStoredSessionHint = () => {
  try {
    return (
      sessionStorage.getItem(SESSION_HINT_KEY) === "1" ||
      localStorage.getItem(SESSION_HINT_KEY) === "1"
    );
  } catch {
    return false;
  }
};

/**
 * Should we send this visitor to /dashboard on first paint instead of the
 * public landing page? Uses only synchronously-readable evidence.
 */
export const getInitialSessionHint = () =>
  hasStoredSessionHint() || Boolean(getInitialUser());

/**
 * Detects a "remember me" session so a successful `/me` revalidation does not
 * downgrade a localStorage profile to sessionStorage (which is what made a
 * returning user in a new tab look logged-out and re-trigger the flash).
 */
export const prefersPersistentStorage = () => {
  try {
    return Boolean(localStorage.getItem(USER_CACHE_KEY));
  } catch {
    return false;
  }
};

export const getInitialUser = () => {
  try {
    const sessionCached = sessionStorage.getItem(USER_CACHE_KEY);
    if (sessionCached) return JSON.parse(sessionCached);
    const localCached = localStorage.getItem(USER_CACHE_KEY);
    if (localCached) return JSON.parse(localCached);
    return null;
  } catch {
    return null;
  }
};

export const saveUserCache = (frontendUser, rememberMe = false) => {
  try {
    if (!frontendUser) {
      sessionStorage.removeItem(USER_CACHE_KEY);
      localStorage.removeItem(USER_CACHE_KEY);
      return;
    }
    if (rememberMe) {
      // SEC-CLIENT-03: Strip sensitive PII before writing to persistent localStorage
      // under Remember-Me (compliance with DPDP Act 2023 & OWASP ASVS V8.3 on shared devices).
      const {
        phone: _phone,
        mobile: _mobile,
        dob: _dob,
        dateOfBirth: _dateOfBirth,
        date_of_birth: _date_of_birth,
        location: _location,
        education: _education,
        ...safeUser
      } = frontendUser;
      localStorage.setItem(USER_CACHE_KEY, JSON.stringify(safeUser));
      sessionStorage.removeItem(USER_CACHE_KEY);
    } else {
      sessionStorage.setItem(USER_CACHE_KEY, JSON.stringify(frontendUser));
      localStorage.removeItem(USER_CACHE_KEY);
    }
  } catch {
    // storage may throw in private mode
  }
};

export const applyAuthSession = ({ csrfToken } = {}) => {
  clearLegacyAuthStorage();
  if (csrfToken) setCsrfToken(csrfToken);
};

// Backward-compatible alias for existing imports
export const saveAuthTokens = applyAuthSession;

export const clearAuthTokens = () => {
  clearLegacyAuthStorage();
  clearCsrfToken();
  clearSessionHint();
  try {
    sessionStorage.removeItem(USER_CACHE_KEY);
    localStorage.removeItem(USER_CACHE_KEY);
    // Clear encrypted offline answer buffers and other sensitive localStorage
    try {
      Object.keys(localStorage).forEach((k) => {
        if (k.startsWith("trstprep_answers_")) localStorage.removeItem(k);
      });
    } catch {}
  } catch {
    // storage may throw in private mode
  }
};
