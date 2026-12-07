import logger from "../infrastructure/logger/logger.js";
import {
  getComingSoonStatus,
  getFullSettings,
  isFeatureEnabled,
} from "../services/SettingsService.js";

const deny = (res, statusCode) =>
  res.status(statusCode).json({
    success: false,
    code: "FEATURE_UNAVAILABLE",
    message: "This feature is currently unavailable.",
  });

/**
 * Enforce admin-configured page/feature availability on content APIs.
 *
 * SettingsService is the single source of truth:
 * - `pageKey` is a coming-soon key (e.g. "videos", "studyGroups"). The request
 *   is denied only when that page is explicitly marked coming-soon.
 * - `featureKey` is an optional global feature toggle (settings.features).
 *   It is denied only when the key is explicitly configured as false; an
 *   absent key stays allowed so a new content route is never dark by default.
 *
 * Failure policy: FAIL OPEN. This is an availability gate, not an
 * authorization gate - authentication, entitlement and ownership checks still
 * protect the data behind it. A transient settings-store outage must not take
 * content APIs down, so a settings read error is logged and the request is
 * allowed through.
 *
 * Denied responses are stable and minimal: { success:false,
 * code:"FEATURE_UNAVAILABLE" } with HTTP 423 (Locked) by default.
 */
export function requireFeatureAvailable(
  pageKey,
  { featureKey = null, statusCode = 423 } = {},
) {
  return async function featureAvailability(_req, res, next) {
    try {
      if (pageKey) {
        const comingSoon = await getComingSoonStatus(pageKey);
        if (comingSoon?.enabled) return deny(res, statusCode);
      }

      if (featureKey) {
        const settings = await getFullSettings();
        const explicitlyConfigured = Object.prototype.hasOwnProperty.call(
          settings.features || {},
          featureKey,
        );
        if (explicitlyConfigured && !(await isFeatureEnabled(featureKey))) {
          return deny(res, statusCode);
        }
      }

      return next();
    } catch (error) {
      logger.warn(
        "[featureAvailability] settings unavailable; allowing request:",
        error?.message || error,
      );
      return next();
    }
  };
}

export default requireFeatureAvailable;
