import { consumeTwoFactorProof } from "../../services/auth/twoFactorReplay.js";
import { runWithRequestIdentity } from "../../../config/database-replicas.js";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { resolveUserPermissions } from "./adminPermissions.js";
import {
  generateToken,
  clearAuthCookies,
  validatePasswordStrength,
  setAuthCookies,
} from "./auth.service.js";
import { getRefreshSecret } from "./refreshSecret.js";
import {
  bearerSessionFields,
  readRefreshCredential,
} from "./sessionTransport.js";
import {
  ROLES,
  SESSION_IDLE_TIMEOUT_MS,
  ADMIN_IDLE_TIMEOUT_MS,
  SESSION_ABSOLUTE_TIMEOUT_MS,
  isSessionExpired,
  invalidateSessionCache,
  invalidateUserCache,
} from "../../middleware/auth.middleware.js";
import {
  logAuditEvent,
  AUDIT_ACTIONS,
} from "../../middleware/audit.middleware.js";
import {
  checkAccountLockout,
  recordLoginAttempt,
  clearLoginAttempts,
} from "../../middleware/lockout.middleware.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { messageBroker } from "../../infrastructure/events/messageBroker.js";
import { getIO } from "../../infrastructure/websocket/websocketManager.js";
import { getClientIp } from "../../shared/utils/clientIp.js";
import {
  captureSession,
  invalidateSession,
  setSessionRefreshHash,
  getSessionForRefresh,
  verifyRefreshTokenForSession,
  rotateSessionRefreshHash,
} from "../../services/SessionCaptureService.js";
import { twoFactorService } from "./twoFactor.service.js";
import { sanitizeUser } from "../../shared/utils/user-utils.js";
import { OAuth2Client } from "google-auth-library";
import {
  generateCsrfToken,
  storeCsrfToken,
  setCsrfCookie,
  deleteCsrfToken,
} from "../../middleware/csrf.middleware.js";
import { isTransientDbError } from "../../shared/utils/db-errors.js";
import { sendVerificationEmail } from "../../infrastructure/email/emailService.js";
import {
  isDisposableEmail,
  isDomainAllowed,
  verifyDomainHasMx,
} from "../../utils/email-validator.js";
import {
  isFeatureEnabled,
  getFullSettings,
  getRuntimeSecuritySettings,
} from "../../services/SettingsService.js";
import logger from "../../infrastructure/logger/logger.js";

const BCRYPT_SALT_ROUNDS = 12;

const getGoogleClientId = () => {
  return process.env.GOOGLE_CLIENT_ID || null;
};

const googleClientId = getGoogleClientId();
const googleClient = googleClientId ? new OAuth2Client(googleClientId) : null;

if (!googleClientId) {
  logger.warn("Google OAuth disabled: GOOGLE_CLIENT_ID not set");
}

// getClientIp is imported from ../../shared/utils/clientIp.js

// Append-only security audit for authentication events. Best-effort: never
// disrupts the request flow (logAuditEvent swallows its own errors).
const auditAuth = (
  req,
  { action, status = "success", detail = {}, userId = null, sessionId = null },
) =>
  logAuditEvent({
    action,
    resource: "auth",
    entityType: "session",
    entityId: sessionId || null,
    adminId: userId,
    ipAddress: getClientIp(req),
    userAgent: req.headers["user-agent"] || "unknown",
    status,
    requestMethod: req.method,
    requestPath: req.originalUrl,
    details: detail,
  });

export const authController = {
  // POST /api/auth/login
  login: async (req, res, next) => {
    try {
      const { email, password } = req.body;
      const ipAddress = getClientIp(req);
      const userAgent = req.headers["user-agent"];

      if (!email || !password) {
        return res.status(400).json({
          success: false,
          message: "Please provide email and password",
        });
      }

      const { user, passwordHash } = await dbHelpers.withTransaction(
        async (client) => {
          await client.query("SELECT set_config('app.login_email', $1, true)", [
            email,
          ]);
          const [user] = await dbHelpers.find(
            "users",
            { email },
            1,
            null,
            null,
            client,
          );
          if (!user) return { user: null, passwordHash: null };
          // The generic user projection excludes password hashes.
          const { rows } = await client.query(
            "SELECT password FROM users WHERE email = $1",
            [email],
          );
          return { user, passwordHash: rows[0]?.password };
        },
      );
      if (!user) {
        // Constant-time mitigation against account-enumeration timing oracle
        await bcrypt
          .compare(
            String(password || ""),
            "$2b$12$C6UzMDM.H6dfI/f/IKcEeO1uF9/kX6j0jF4v2dR8aD4Y3R1lG3Y8m",
          )
          .catch(() => {});
        // Record failed attempt for non-existent user
        await recordLoginAttempt(email, ipAddress, false, userAgent);
        return res.status(401).json({
          success: false,
          message: "Invalid email or password",
        });
      }

      // Check if user is active
      if (user.isActive === false || user.isDeactivated === true) {
        await recordLoginAttempt(email, ipAddress, false, userAgent);
        return res.status(403).json({
          success: false,
          message: "Your account has been deactivated. Please contact support.",
        });
      }

      if (!passwordHash) {
        await bcrypt
          .compare(
            String(password || ""),
            "$2b$12$C6UzMDM.H6dfI/f/IKcEeO1uF9/kX6j0jF4v2dR8aD4Y3R1lG3Y8m",
          )
          .catch(() => {});
        // Account has no password set (e.g. OAuth-only). Treat as invalid creds.
        await recordLoginAttempt(email, ipAddress, false, userAgent);
        return res.status(401).json({
          success: false,
          message: "Invalid email or password",
        });
      }
      const isPasswordValid = await bcrypt.compare(password, passwordHash);
      if (!isPasswordValid) {
        // Record failed attempt
        await recordLoginAttempt(email, ipAddress, false, userAgent);
        auditAuth(req, {
          action: AUDIT_ACTIONS.LOGIN_FAILED,
          status: "failure",
          detail: { email },
          userId: user._id || user.id,
        });
        return res.status(401).json({
          success: false,
          message: "Invalid email or password",
        });
      }

      // Use only the verified account identity for the 2FA and session queries.
      return await runWithRequestIdentity(
        { userId: user.id ?? user._id },
        async () => {
          // Record successful login. Set a flag so lockoutMiddleware's finish
          // handler skips its duplicate success insert (was double-logging).
          res.locals.loginAttemptRecorded = true;

          // ── 2FA GATE ──────────────────────────────────────────────────────
          // If the user has 2FA enabled, do NOT issue session/tokens yet.
          // Return a short-lived temp token so the client can send the TOTP
          // code via POST /api/auth/login/2fa.
          // Run the independent login-attempt insert, 2FA check, and security
          // settings lookup concurrently to cut sequential DB RTTs.
          const userId2fa = user._id || user.id;
          try {
            const { pool } =
              await import("../../infrastructure/database/postgres-helpers.js");
            const [, twoFaRow, securitySettings] = await Promise.all([
              recordLoginAttempt(email, ipAddress, true, userAgent),
              pool.query(
                "SELECT enabled FROM two_factor_secrets WHERE user_id = $1",
                [String(userId2fa)],
              ),
              getRuntimeSecuritySettings(),
            ]);
            if (
              securitySettings.twoFactorAuth &&
              twoFaRow.rows.length > 0 &&
              twoFaRow.rows[0].enabled === true
            ) {
              const rememberMe = Boolean(req.body.rememberMe);
              // L4: dedicated JWT_2FA_SECRET is preferred for the 2FA temp token
              // (isolates it from session-token verifiers); the JWT_SECRET
              // fallback is kept intentionally for envs without the dedicated
              // secret — no behavior change.
              const tempToken = jwt.sign(
                {
                  userId: userId2fa,
                  role: user.role,
                  type: "2fa-pending",
                  rememberMe,
                },
                process.env.JWT_2FA_SECRET || process.env.JWT_SECRET,
                { expiresIn: "5m" },
              );
              return res.status(200).json({
                success: true,
                requires2FA: true,
                message: "Two-factor authentication required",
                data: { tempToken },
              });
            }
          } catch (twoFaErr) {
            // Fail-closed: if we cannot verify whether 2FA is enabled for this user,
            // we must NOT issue session tokens. An attacker who can cause a DB error
            // on this specific query could otherwise bypass 2FA entirely.
            logger.error(
              "[Auth] 2FA check failed (fail-closed):",
              twoFaErr.message,
            );
            return res.status(401).json({
              success: false,
              message:
                "Two-factor verification is currently unavailable. Please try again later.",
              code: "TWOFA_CHECK_UNAVAILABLE",
            });
          }
          // ── END 2FA GATE ──────────────────────────────────────────────────

          const userId = user._id || user.id;

          // SESSION-SEC: Determine session limit based on role/pro status
          // Admins are unlimited by default; free=1, pro=3.
          // Explicit users.session_limit overrides all (null/undefined = use default).
          let sessionLimit = 1; // Default for free users
          if (user.role === ROLES.ADMIN) {
            sessionLimit = Infinity; // Admin unlimited
            // Explicit override still respected if admin has session_limit set
            if (
              user.session_limit !== null &&
              user.session_limit !== undefined
            ) {
              sessionLimit = user.session_limit;
              // null explicitly means unlimited for admin; numeric string handled
              if (sessionLimit === null) sessionLimit = Infinity;
            }
          } else if (
            user.session_limit !== null &&
            user.session_limit !== undefined
          ) {
            sessionLimit = user.session_limit; // Admin-configured override
          } else if (user.isProUser) {
            sessionLimit = 3; // Pro users get 3 sessions
          }

          // SESSION-SEC: Capture/reuse session FIRST so we know which session_id
          // this login will use. This prevents a race where a rapid duplicate login
          // (React StrictMode, network retry) evicts the session the first login
          // just created, leaving the browser holding a dead session JWT.
          const sessionId = await captureSession(req, userId, "web");
          if (!sessionId) {
            return res.status(503).json({
              success: false,
              code: "SESSION_CREATION_FAILED",
              message:
                "Unable to establish a secure session. Please try again.",
            });
          }

          // SESSION-SEC: Detect existing active sessions on other devices and
          // enforce the session limit, but never evict the session we just reused.
          // Skip enforcement entirely for unlimited (Infinity/null) admins.
          let previousSession = false;
          let otherSessions = [];
          try {
            const { pool } =
              await import("../../infrastructure/database/postgres-helpers.js");
            let client;
            try {
              client = await pool.connect();
              await client.query("BEGIN");

              // Lock user sessions to prevent TOCTOU race
              await client.query(
                `SELECT 1 FROM user_sessions WHERE user_id = $1 FOR UPDATE`,
                [String(userId)],
              );

              const activeResult = await client.query(
                `SELECT session_id, device_type, browser, os, country, city, last_active
                FROM user_sessions
                WHERE user_id = $1 AND is_active = true
                ORDER BY last_active DESC`,
                [String(userId)],
              );
              const activeRows = activeResult.rows;

              const limitNum = Number(sessionLimit);
              let sessionsToRevoke = [];
              if (Number.isFinite(limitNum) && activeRows.length > limitNum) {
                sessionsToRevoke = activeRows
                  .filter((s) => s.session_id !== sessionId)
                  .slice(limitNum - 1);

                if (sessionsToRevoke.length > 0) {
                  const revokeIds = sessionsToRevoke.map((s) => s.session_id);
                  await client.query(
                    `UPDATE user_sessions SET is_active = false WHERE session_id = ANY($1)`,
                    [revokeIds],
                  );
                }
              }

              // Read remaining active sessions inside the same transaction
              // (sees our UPDATE above) instead of paying a second round-trip
              // transaction after COMMIT.
              const remainingResult = await client.query(
                `SELECT session_id, device_type, browser, os, country, city, last_active
                FROM user_sessions
                WHERE user_id = $1 AND is_active = true
                  AND ($2::text = '' OR session_id != $2)
                ORDER BY last_active DESC`,
                [String(userId), sessionId || ""],
              );
              await client.query("COMMIT");

              if (sessionsToRevoke.length > 0) {
                await Promise.all(
                  sessionsToRevoke.map((row) =>
                    invalidateSession(
                      row.session_id,
                      "system:limit-enforcement",
                    ),
                  ),
                );
                logger.info(
                  `[Auth] Evicted ${sessionsToRevoke.length} session(s) for user ${userId} (limit: ${sessionLimit})`,
                );
              }
              otherSessions = remainingResult.rows.slice(0, 5).map((s) => ({
                deviceType: s.device_type,
                browser: s.browser,
                os: s.os,
                country: s.country,
                city: s.city,
                lastActive: s.last_active,
              }));
              previousSession = remainingResult.rows.length > 0;
            } catch (err) {
              await client?.query("ROLLBACK");
              throw err;
            } finally {
              client?.release();
            }
          } catch (limitErr) {
            logger.error(
              "[Auth] Session limit enforcement failed (fail-closed):",
              limitErr.message,
            );
            return res.status(503).json({
              success: false,
              code: "SESSION_LIMIT_CHECK_FAILED",
              message: "Unable to verify session limits. Please try again.",
            });
          }

          const rememberMe = Boolean(req.body.rememberMe);

          // Generate tokens — embed sessionId + rememberMe so middleware can enforce 3d vs 7d idle.
          const token = generateToken(userId, user.role, {
            claims: { ...(sessionId ? { sessionId } : {}), rememberMe },
          });
          const refreshToken = generateToken(userId, user.role, {
            secret: getRefreshSecret(),
            expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
            claims: {
              refreshTokenVersion:
                user.refreshTokenVersion ?? user.refresh_token_version ?? 0,
              rememberMe,
              ...(sessionId ? { sessionId } : {}),
            },
          });

          // Generate and store initial CSRF token for the session
          const csrfToken = generateCsrfToken();
          // Bind refresh token, clear stale session cache, and persist CSRF
          // concurrently — these three operations are independent.
          await Promise.all([
            sessionId
              ? setSessionRefreshHash(sessionId, refreshToken)
              : Promise.resolve(),
            sessionId ? invalidateSessionCache(sessionId) : Promise.resolve(),
            storeCsrfToken(token, csrfToken),
          ]);
          setAuthCookies(res, { token, refreshToken, rememberMe });
          setCsrfCookie(res, csrfToken);

          auditAuth(req, {
            action: AUDIT_ACTIONS.LOGIN,
            detail: { sessionId },
            userId,
            sessionId,
          });

          // Remove password from response
          const userWithoutPassword = sanitizeUser(user);
          if (user.role === "admin" || user.is_admin || user.isAdmin) {
            userWithoutPassword.permissions =
              await resolveUserPermissions(user);
          }

          res.status(200).json({
            success: true,
            message: "Login successful",
            data: {
              ...bearerSessionFields(req, token, refreshToken),
              user: userWithoutPassword,
              sessionId,
              csrfToken,
              rememberMe,
              previousSession,
              otherSessions,
            },
          });
        },
      );
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/register
  register: async (req, res, next) => {
    try {
      const { name, email, password } = req.body;
      const rawMobile = req.body.mobile ?? req.body.phone;
      let mobile = rawMobile;
      if (typeof mobile === "string") {
        mobile = mobile.replace(/[\s-]/g, "");
        if (mobile.startsWith("+91")) {
          mobile = mobile.slice(3);
        } else if (mobile.startsWith("91") && mobile.length === 12) {
          mobile = mobile.slice(2);
        }
        mobile = mobile.trim();
      }
      req.body.mobile = mobile;

      if (!name || !email || !password) {
        return res.status(400).json({
          success: false,
          message: "Please provide name, email, and password",
        });
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        return res.status(400).json({
          success: false,
          message: "Invalid email format",
        });
      }

      // Check disposable / temporary email domain blocklist if enabled
      try {
        const blockDisposable = await isFeatureEnabled("blockDisposableEmails");
        if (blockDisposable && isDisposableEmail(email)) {
          return res.status(400).json({
            success: false,
            code: "DISPOSABLE_EMAIL_BLOCKED",
            message:
              "Disposable and temporary email addresses are not allowed. Please use a permanent email address.",
          });
        }
      } catch (disposableCheckErr) {
        logger.warn(
          "[Auth] Disposable email check failed (non-fatal):",
          disposableCheckErr.message,
        );
      }

      // Check allowed email domains if allowlist enforcement is enabled
      try {
        const enforceAllowlist = await isFeatureEnabled(
          "enforceDomainAllowlist",
        );
        if (enforceAllowlist) {
          const settings = await getFullSettings();
          const allowedConfig =
            settings?.security?.allowedEmailDomains ||
            settings?.allowedEmailDomains;
          if (!isDomainAllowed(email, allowedConfig)) {
            return res.status(400).json({
              success: false,
              code: "EMAIL_DOMAIN_NOT_ALLOWED",
              message:
                "This email domain is not permitted for registration. Please use an allowed email domain.",
            });
          }
        }
      } catch (allowlistErr) {
        logger.warn(
          "[Auth] Domain allowlist check failed (non-fatal):",
          allowlistErr.message,
        );
      }

      // Check real-time DNS MX record verification if enabled
      try {
        const verifyMx = await isFeatureEnabled("verifyEmailMx");
        if (verifyMx) {
          const mxResult = await verifyDomainHasMx(email);
          if (!mxResult.isValid) {
            return res.status(400).json({
              success: false,
              code: "EMAIL_DOMAIN_INVALID_MX",
              message:
                mxResult.reason ||
                "Email domain does not exist or cannot receive email.",
            });
          }
        }
      } catch (mxErr) {
        logger.warn("[Auth] DNS MX check failed (non-fatal):", mxErr.message);
      }

      if (mobile) {
        const mobileRegex = /^[6-9]\d{9}$/;
        if (!mobileRegex.test(mobile)) {
          return res.status(400).json({
            success: false,
            message:
              "Invalid mobile format (must be 10 digits starting with 6-9)",
          });
        }
      }

      // Validate password strength (Issue #13)
      const securitySettings = await getRuntimeSecuritySettings();
      const passwordValidation = validatePasswordStrength(password, {
        minLength: securitySettings.passwordMinLength,
        complexityEnabled: securitySettings.passwordComplexity,
      });
      if (!passwordValidation.isValid) {
        return res.status(400).json({
          success: false,
          message: "Password does not meet requirements",
          errors: passwordValidation.errors,
        });
      }

      const respond = () =>
        res.status(202).json({
          success: true,
          message:
            "If verification is needed, check your email. Otherwise, sign in.",
          data: { registrationAccepted: true },
        });
      const normalizedEmail = email.toLowerCase().trim();
      const existingUser = await dbHelpers.findOne("users", {
        email: normalizedEmail,
      });
      if (existingUser) return respond();

      // Hash password
      const salt = await bcrypt.genSalt(BCRYPT_SALT_ROUNDS);
      const hashedPassword = await bcrypt.hash(password, salt);

      // Email verification is enforced by protect(). The admin feature toggle
      // is authoritative; production still auto-verifies when SMTP is absent
      // because there is no usable verification channel in that configuration.
      const mailerConfigured = !!(
        process.env.SMTP_HOST &&
        process.env.SMTP_USER &&
        process.env.SMTP_PASS
      );
      let emailVerificationEnabled = true;
      try {
        emailVerificationEnabled = await isFeatureEnabled("emailVerification");
      } catch (settingsErr) {
        logger.warn(
          "[Auth] Email verification setting unavailable; keeping verification enabled:",
          settingsErr.message,
        );
      }
      const autoVerifyEmail =
        !emailVerificationEnabled ||
        process.env.NODE_ENV !== "production" ||
        !mailerConfigured;

      // Create user
      const userData = {
        name: name.trim(),
        email: email.toLowerCase().trim(),
        password: hashedPassword,
        mobile: mobile || "",
        role: "user",
        isProUser: false,
        isEmailVerified: autoVerifyEmail,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      let newUser;
      try {
        newUser = await dbHelpers.insertOne("users", userData);
      } catch (error) {
        if (
          error.code === "23505" &&
          (await dbHelpers.findOne("users", { email: normalizedEmail }))
        )
          return respond();
        throw error;
      }
      if (!autoVerifyEmail) {
        try {
          const verificationToken = jwt.sign(
            {
              id: newUser._id || newUser.id,
              type: "email-verification",
              jti: crypto.randomUUID(),
            },
            process.env.JWT_RESET_SECRET || process.env.JWT_SECRET,
            { expiresIn: "24h" },
          );
          await sendVerificationEmail(
            newUser.email,
            newUser.name,
            verificationToken,
          );
        } catch {
          logger.warn("[Auth] Registration verification delivery failed");
        }
      }

      // Emit WebSocket event for new user registration (admin notification)
      try {
        const io = getIO();
        if (io) {
          io.to("admin").emit("user:registered", {
            userId: newUser._id || newUser.id,
            email: newUser.email,
            name: newUser.name,
            role: newUser.role,
            timestamp: new Date().toISOString(),
          });
        }
      } catch (wsErr) {
        // WebSocket emit failure should not break registration
        logger.warn("Failed to emit user:registered event:", wsErr.message);
      }

      // Publish user registration event asynchronously to decouple welcoming notifications
      try {
        await messageBroker.publish("user.registered", {
          email: newUser.email,
          name: newUser.name,
        });
      } catch (evtErr) {
        logger.warn("Failed to publish user.registered event:", evtErr.message);
      }

      Promise.allSettled([
        invalidateResponseCache("public-stats-v2"),
        invalidateResponseCache("admin-analytics-funnel"),
      ]).catch(() => {});

      return respond();
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/google
  googleLogin: async (req, res, _next) => {
    try {
      if (!googleClient) {
        return res
          .status(503)
          .json({ success: false, message: "Google OAuth is not configured" });
      }

      const { credential } = req.body;
      if (!credential) {
        return res
          .status(400)
          .json({ success: false, message: "Google credential is required" });
      }

      // Verify Google Token
      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: googleClientId,
      });
      const payload = ticket.getPayload();
      const { email, name, picture, email_verified } = payload;

      if (!email_verified) {
        return res
          .status(400)
          .json({ success: false, message: "Google email is not verified" });
      }

      const ipAddress = getClientIp(req);
      const userAgent = req.headers["user-agent"];

      let user;
      user = await dbHelpers.findOne("users", { email: email.toLowerCase() });

      if (user) {
        if (user.isActive === false || user.isDeactivated === true) {
          return res.status(403).json({
            success: false,
            message: "Your account has been deactivated.",
          });
        }
      } else {
        // Create new user since they don't exist
        const salt = await bcrypt.genSalt(BCRYPT_SALT_ROUNDS);
        // A02: use a cryptographically secure random value, not Math.random(),
        // for the auto-generated password of Google-OAuth-provisioned users.
        const randomPassword = await bcrypt.hash(
          crypto.randomBytes(18).toString("base64") + "A1!",
          salt,
        );

        const userData = {
          name: name.trim(),
          email: email.toLowerCase().trim(),
          password: randomPassword,
          mobile: "",
          role: "user",
          isProUser: false,
          isEmailVerified: true,
          avatar: picture,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        user = await dbHelpers.insertOne("users", userData);

        try {
          await messageBroker.publish("user.registered", {
            email: user.email,
            name: user.name,
          });
        } catch (evtErr) {
          logger.warn(
            "Failed to publish user.registered event for Google user:",
            evtErr.message,
          );
        }
      }

      await recordLoginAttempt(email, ipAddress, true, userAgent);
      res.locals.loginAttemptRecorded = true;
      const userId = user._id || user.id;

      // ── 2FA GATE (Google OAuth) ─────────────────────────────────────────
      // Enforce TOTP 2FA on Google OAuth logins just like password logins so
      // linked OAuth accounts cannot downgrade 2FA protection.
      try {
        const { pool } =
          await import("../../infrastructure/database/postgres-helpers.js");
        const twoFaRow = await pool.query(
          "SELECT enabled FROM two_factor_secrets WHERE user_id = $1",
          [String(userId)],
        );
        const securitySettings = await getRuntimeSecuritySettings();
        if (
          securitySettings.twoFactorAuth &&
          twoFaRow.rows.length > 0 &&
          twoFaRow.rows[0].enabled === true
        ) {
          const rememberMe2fa = Boolean(req.body.rememberMe !== false);
          const tempToken = jwt.sign(
            {
              userId,
              role: user.role,
              type: "2fa-pending",
              rememberMe: rememberMe2fa,
            },
            process.env.JWT_2FA_SECRET || process.env.JWT_SECRET,
            { expiresIn: "5m" },
          );
          return res.status(200).json({
            success: true,
            requires2FA: true,
            message: "Two-factor authentication required",
            data: { tempToken },
          });
        }
      } catch (twoFaErr) {
        logger.error(
          "[Auth Google] 2FA check failed (fail-closed):",
          twoFaErr.message,
        );
        return res.status(401).json({
          success: false,
          message:
            "Two-factor verification is currently unavailable. Please try again later.",
          code: "TWOFA_CHECK_UNAVAILABLE",
        });
      }
      // ── END 2FA GATE ──────────────────────────────────────────────────

      // SESSION-SEC: Determine session limit (single admin tier unlimited)
      let googleSessionLimit = 1;
      if (user.role === ROLES.ADMIN) {
        googleSessionLimit = Infinity;
        if (user.session_limit !== null && user.session_limit !== undefined) {
          googleSessionLimit = user.session_limit;
          if (googleSessionLimit === null) googleSessionLimit = Infinity;
        }
      } else if (
        user.session_limit !== null &&
        user.session_limit !== undefined
      ) {
        googleSessionLimit = user.session_limit;
      } else if (user.isProUser) {
        googleSessionLimit = 3;
      }

      const sessionId = await captureSession(req, userId, "web");
      if (!sessionId) {
        return res.status(503).json({
          success: false,
          code: "SESSION_CREATION_FAILED",
          message: "Unable to establish a secure session. Please try again.",
        });
      }

      // Enforce session limit after capture (same as email login, never evict current)
      const googleLimitNum = Number(googleSessionLimit);
      if (sessionId && Number.isFinite(googleLimitNum)) {
        try {
          const { pool } =
            await import("../../infrastructure/database/postgres-helpers.js");
          let client;
          try {
            client = await pool.connect();
            await client.query("BEGIN");
            await client.query(
              `SELECT 1 FROM user_sessions WHERE user_id = $1 FOR UPDATE`,
              [String(userId)],
            );
            const activeResult = await client.query(
              `SELECT session_id FROM user_sessions WHERE user_id = $1 AND is_active = true ORDER BY last_active DESC`,
              [String(userId)],
            );
            const activeRows = activeResult.rows;
            if (activeRows.length > googleLimitNum) {
              const sessionsToRevoke = activeRows
                .filter((s) => s.session_id !== sessionId)
                .slice(googleLimitNum - 1);
              if (sessionsToRevoke.length > 0) {
                const revokeIds = sessionsToRevoke.map((s) => s.session_id);
                await client.query(
                  `UPDATE user_sessions SET is_active = false WHERE session_id = ANY($1)`,
                  [revokeIds],
                );
                await client.query("COMMIT");
                for (const row of sessionsToRevoke) {
                  await invalidateSession(
                    row.session_id,
                    "system:limit-enforcement",
                  );
                }
                logger.info(
                  `[Auth Google] Evicted ${sessionsToRevoke.length} session(s) for user ${userId} (limit: ${googleSessionLimit})`,
                );
              } else {
                await client.query("COMMIT");
              }
            } else {
              await client.query("COMMIT");
            }
          } catch (err) {
            await client?.query("ROLLBACK");
            throw err;
          } finally {
            client?.release();
          }
        } catch (limitErr) {
          logger.error(
            "[Auth Google] Session limit enforcement failed (fail-closed):",
            limitErr.message,
          );
          return res.status(503).json({
            success: false,
            code: "SESSION_LIMIT_CHECK_FAILED",
            message: "Unable to verify session limits. Please try again.",
          });
        }
      }

      const rememberMe = Boolean(req.body.rememberMe !== false);

      const token = generateToken(userId, user.role, {
        claims: { ...(sessionId ? { sessionId } : {}), rememberMe },
      });
      const refreshToken = generateToken(userId, user.role, {
        secret: getRefreshSecret(),
        expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
        claims: {
          refreshTokenVersion:
            user.refreshTokenVersion ?? user.refresh_token_version ?? 0,
          rememberMe,
          ...(sessionId ? { sessionId } : {}),
        },
      });

      // Bind this device's refresh token to its session (per-device revocation)
      if (sessionId) await setSessionRefreshHash(sessionId, refreshToken);

      setAuthCookies(res, { token, refreshToken, rememberMe });

      // Generate and store initial CSRF token for the session
      const csrfToken = generateCsrfToken();
      await storeCsrfToken(token, csrfToken);
      setCsrfCookie(res, csrfToken);

      auditAuth(req, {
        action: AUDIT_ACTIONS.LOGIN,
        detail: { sessionId, method: "google" },
        userId,
        sessionId,
      });

      const userWithoutPassword = sanitizeUser(user);
      if (user.role === "admin" || user.is_admin || user.isAdmin) {
        userWithoutPassword.permissions = await resolveUserPermissions(user);
      }

      res.status(200).json({
        success: true,
        message: "Login successful",
        data: {
          ...bearerSessionFields(req, token, refreshToken),
          user: userWithoutPassword,
          sessionId,
          csrfToken,
          rememberMe,
        },
      });
    } catch (error) {
      logger.error("Google Auth Error:", error);
      return res
        .status(401)
        .json({ success: false, message: "Invalid Google credential" });
    }
  },

  // POST /api/auth/logout
  logout: async (req, res, next) => {
    try {
      // Invalidate current session in user_sessions table so it stops appearing as active
      const sessionId = req.user?.sessionId;
      if (sessionId) {
        try {
          // L1: revokedBy must be a string sessionId — invalidateSession()
          // emits it in the `session:revoked` WS payload, so passing the
          // user object here would serialize unpredictably for consumers.
          await invalidateSession(sessionId, sessionId);
        } catch (sessionErr) {
          // Non-fatal — still complete the logout
          logger.warn(
            "[Auth] Failed to invalidate session on logout (non-fatal):",
            sessionErr.message,
          );
        }
        // H2 FIX: close the L1 cache window — evict the session from the
        // in-memory + Redis session cache so a revoked session cannot keep
        // authenticating until TTL expiry. Best-effort (never blocks logout).
        try {
          await invalidateSessionCache(sessionId);
        } catch (cacheErr) {
          // Best-effort: revoked session may briefly re-auth until TTL if this fails.
          logger.warn(
            "[Auth] invalidateSessionCache failed:",
            cacheErr?.message,
          );
        }
      }
      // Per-device revocation: invalidateSession() above already deactivated
      // this device's session row, and verifyRefreshTokenForSession() rejects
      // refresh tokens bound to inactive sessions — so this device's refresh
      // token is dead without touching other devices. Only fall back to the
      // global refresh_token_version bump for legacy tokens with no sessionId;
      // bumping globally signs out EVERY device (phone, other browser, other
      // app) and was why logging out anywhere forced re-login everywhere.
      if (req.user?.id && !sessionId) {
        await dbHelpers.query(
          "UPDATE users SET refresh_token_version = refresh_token_version + 1 WHERE id = $1",
          [req.user.id],
        );
        // H2 FIX: the version bump above makes the cached user row stale —
        // evict it so the next request re-reads the new version (else the
        // old cached version keeps validating revoked refresh tokens).
        try {
          await invalidateUserCache(req.user.id);
        } catch (cacheErr) {
          // Best-effort: stale user row keeps validating a revoked refresh token.
          logger.warn("[Auth] invalidateUserCache failed:", cacheErr?.message);
        }
      }
      // Evict the SWR-cached /me body for this user so a logged-out browser
      // never receives a stale authenticated payload (defense in depth —
      // protect() would already 401 the next /me without a valid token).
      invalidateResponseCache("auth-me").catch(() => {});

      auditAuth(req, {
        action: AUDIT_ACTIONS.LOGOUT,
        detail: { sessionId, revokedAllDevices: !sessionId },
        userId: req.user?.id || null,
        sessionId,
      });
      // M5 FIX: destroy the CSRF token bound to this access token so a
      // logged-out token's CSRF cannot be replayed. Best-effort.
      if (req.authToken) {
        try {
          await deleteCsrfToken(req.authToken);
        } catch (csrfErr) {
          // Best-effort: a logged-out token's CSRF cannot be replayed only if this succeeds.
          logger.warn("[Auth] deleteCsrfToken failed:", csrfErr?.message);
        }
      }
      clearAuthCookies(res);
      res.status(200).json({
        success: true,
        message: "Logout successful",
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/refresh
  refreshToken: async (req, res, next) => {
    try {
      const refreshToken = readRefreshCredential(req);

      // Verify every request with the same server-controlled key and
      // algorithm. Missing or malformed inputs are rejected by the verifier.
      const decoded = jwt.verify(refreshToken, getRefreshSecret(), {
        algorithms: ["HS256"],
      });

      // Fail closed on sessionless refresh tokens: every signer embeds a
      // sessionId, and an access token minted from a sessionless refresh token
      // would be rejected by protect() anyway. Reject here with a clean 401 so
      // legacy tokens cannot keep rotating forever after password reset.
      if (!decoded.sessionId) {
        clearAuthCookies(res);
        return res.status(401).json({
          success: false,
          message: "Your session is no longer valid. Please log in again.",
        });
      }

      return await runWithRequestIdentity({ userId: decoded.id }, async () => {
        // Find user — use findById for consistency with the rest of the codebase.
        // A transient DB/infra failure here must NOT clear the (still-valid)
        // refresh cookie, otherwise a momentary DB blip logs the user out.
        let user;
        try {
          user = await dbHelpers.findById("users", decoded.id);
        } catch (dbErr) {
          if (isTransientDbError(dbErr)) {
            logger.warn(
              "[Auth] Refresh temporarily unavailable:",
              dbErr.message,
            );
            return res.status(503).json({
              success: false,
              code: "SERVICE_UNAVAILABLE",
              message: "Service temporarily unavailable. Please try again.",
            });
          }
          throw dbErr;
        }
        if (!user) {
          clearAuthCookies(res);
          return res.status(401).json({
            success: false,
            message: "User not found",
          });
        }

        // Check refresh token version to ensure token hasn't been revoked
        const tokenVersion = decoded.refreshTokenVersion || 0;
        const currentUserVersion =
          user.refreshTokenVersion ?? user.refresh_token_version ?? 0;
        if (tokenVersion !== currentUserVersion) {
          clearAuthCookies(res);
          return res.status(401).json({
            success: false,
            message: "Refresh token invalidated. Please log in again.",
          });
        }

        // Per-device validation: reject a refresh token that doesn't match the
        // one stored for its session (revoked device, or a stale/stolen token).
        // Backward compatible: legacy sessions with no stored hash are accepted
        // and upgraded on rotation below. A transient DB error here bubbles to
        // the catch (503) and does NOT clear cookies.
        if (decoded.sessionId) {
          const session = await getSessionForRefresh(decoded.sessionId);
          const check = verifyRefreshTokenForSession(session, refreshToken);
          if (!check.ok) {
            clearAuthCookies(res);
            logger.warn(
              `[Auth] Refresh rejected for session ${decoded.sessionId}: ${check.reason}`,
            );
            if (check.reason === "replay-detected") {
              // SECURITY ALARM: a rotated refresh token is being replayed, a strong
              // indicator of token theft. Revoke the device session immediately,
              // alert the user in real time, and record the event for forensics.
              try {
                await invalidateSession(decoded.sessionId, "system:replay");
                auditAuth(req, {
                  action: "refresh_replay",
                  status: "failure",
                  detail: {
                    sessionId: decoded.sessionId,
                    reason: "replay-detected",
                  },
                  userId: decoded.id,
                  sessionId: decoded.sessionId,
                });
                try {
                  const io = getIO();
                  io.to(`user:${decoded.id}`).emit("session:security-alert", {
                    type: "refresh_replay",
                    message:
                      "We blocked a suspicious sign-in attempt on one of your devices. Please review your active sessions.",
                    sessionId: decoded.sessionId,
                    at: new Date().toISOString(),
                  });
                  io.to("admin:sessions").emit("session:security-alert", {
                    type: "refresh_replay",
                    userId: decoded.id,
                    sessionId: decoded.sessionId,
                    at: new Date().toISOString(),
                  });
                } catch (wsErr) {
                  logger.warn(
                    "[Auth] Replay security-alert emit failed:",
                    wsErr.message,
                  );
                }
              } catch (revokeErr) {
                logger.warn(
                  "[Auth] Replay session revoke failed:",
                  revokeErr.message,
                );
              }
              return res.status(401).json({
                success: false,
                code: "TOKEN_REPLAY",
                message:
                  "Suspicious activity detected. Your session was revoked. Please sign in again.",
              });
            }
            return res.status(401).json({
              success: false,
              message:
                check.reason === "revoked"
                  ? "This device was signed out. Please log in again."
                  : "Your session is no longer valid. Please log in again.",
            });
          }

          // SESSION-SEC: enforce idle + absolute session expiry on refresh too, so
          // an idle/old session cannot be silently kept alive by refreshing.
          // Honor the runtime sessionTimeout setting with the SAME precedence as
          // protect() (auth.middleware.js) — previously this endpoint used only
          // the env default, so the two layers disagreed about when a session died.
          const securitySettings = await getRuntimeSecuritySettings().catch(
            () => null,
          );
          const rememberMeRefresh =
            decoded.rememberMe === true || decoded.remember_me === true;
          let envIdleThreshold;
          if (rememberMeRefresh) {
            envIdleThreshold = (
              await import("../../middleware/auth.middleware.js")
            ).SESSION_IDLE_REMEMBER_ME_TIMEOUT_MS;
          } else {
            envIdleThreshold =
              decoded.role === ROLES.ADMIN
                ? ADMIN_IDLE_TIMEOUT_MS
                : SESSION_IDLE_TIMEOUT_MS;
          }
          const idleThreshold =
            securitySettings?.sessionTimeout > 0
              ? securitySettings.sessionTimeout * 1000
              : envIdleThreshold;
          const expiry = isSessionExpired(
            session,
            idleThreshold,
            SESSION_ABSOLUTE_TIMEOUT_MS,
          );
          if (expiry.expired) {
            clearAuthCookies(res);
            try {
              await invalidateSession(decoded.sessionId, "system:expired");
              auditAuth(req, {
                action: "session_expired",
                status: "failure",
                detail: { sessionId: decoded.sessionId, reason: expiry.reason },
                userId: decoded.id,
                sessionId: decoded.sessionId,
              });
            } catch (expErr) {
              logger.warn(
                "[Auth] Expired session revoke failed:",
                expErr.message,
              );
            }
            return res.status(401).json({
              success: false,
              code:
                expiry.reason === "absolute"
                  ? "SESSION_EXPIRED"
                  : "SESSION_IDLE_TIMEOUT",
              message:
                expiry.reason === "absolute"
                  ? "Session expired. Please sign in again."
                  : "Session expired due to inactivity. Please sign in again.",
            });
          }
        }

        const rememberMe = Boolean(decoded.rememberMe);

        // Generate new tokens — carry forward the sessionId so the renewed JWT
        // continues to validate against the user_sessions row across the full
        // refresh-token lifetime (otherwise long-lived sessions would suddenly
        // 401 when only the access token had a sessionId and the refresh issued
        // a new one without it).
        const token = generateToken(decoded.id, decoded.role, {
          claims: { sessionId: decoded.sessionId || null, rememberMe },
        });
        const newRefreshToken = generateToken(decoded.id, decoded.role, {
          secret: getRefreshSecret(),
          expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
          claims: {
            refreshTokenVersion: currentUserVersion,
            rememberMe,
            sessionId: decoded.sessionId || null,
          },
        });

        // Rotate the stored per-device hash BEFORE issuing new cookies so the DB
        // and the client's cookie never desync. Transient failures bubble to the
        // catch below (503) and the client keeps its still-valid current cookie.
        if (decoded.sessionId) {
          await rotateSessionRefreshHash(decoded.sessionId, newRefreshToken);
        }

        setAuthCookies(res, {
          token,
          refreshToken: newRefreshToken,
          rememberMe,
        });

        // Generate and store new CSRF token
        const csrfToken = generateCsrfToken();
        await storeCsrfToken(token, csrfToken);
        setCsrfCookie(res, csrfToken);

        auditAuth(req, {
          action: "refresh",
          detail: { sessionId: decoded.sessionId },
          userId: decoded.id,
          sessionId: decoded.sessionId,
        });

        res.status(200).json({
          success: true,
          message: "Token refreshed successfully",
          data: {
            ...bearerSessionFields(req, token, newRefreshToken),
            csrfToken,
            rememberMe,
          },
        });
      });
    } catch (error) {
      // Only destroy the session on a genuine, definitive auth failure.
      if (
        error.name === "JsonWebTokenError" ||
        error.name === "TokenExpiredError"
      ) {
        clearAuthCookies(res);
        return res.status(401).json({
          success: false,
          message: "Invalid or expired refresh token",
        });
      }
      // Transient infra failure — preserve cookies, let the client retry.
      if (isTransientDbError(error)) {
        logger.warn("[Auth] Refresh temporarily unavailable:", error.message);
        return res.status(503).json({
          success: false,
          code: "SERVICE_UNAVAILABLE",
          message: "Service temporarily unavailable. Please try again.",
        });
      }
      next(error);
    }
  },

  // POST /api/auth/forgot-password
  forgotPassword: async (req, res, next) => {
    try {
      const { email } = req.body;

      if (!email) {
        return res.status(400).json({
          success: false,
          message: "Please provide an email address",
        });
      }

      const user = await dbHelpers.findOne("users", { email });
      if (!user) {
        // Don't reveal if user exists or not for security
        return res.status(200).json({
          success: true,
          message:
            "If an account exists with this email, a password reset link has been sent",
        });
      }

      // Generate reset token — use dedicated JWT_RESET_SECRET to isolate from
      // session tokens. Falls back to JWT_SECRET for backward compat.
      // jti enables atomic single-use enforcement in resetPassword.
      const resetToken = jwt.sign(
        {
          id: user._id || user.id,
          type: "password-reset",
          jti: crypto.randomUUID(),
        },
        process.env.JWT_RESET_SECRET || process.env.JWT_SECRET,
        { expiresIn: "1h" },
      );

      // Token expiry is enforced by JWT (1h) — no DB storage needed

      const isHttps = process.env.ENFORCE_HTTPS === "true";
      const resetLink = `${process.env.FRONTEND_URL || `${isHttps ? "https" : "http"}://localhost:5173`}/reset-password?token=${resetToken}`;

      try {
        await messageBroker.publish("user.password_reset_requested", {
          email,
          resetLink,
        });
      } catch (evtErr) {
        logger.warn(
          "Failed to publish user.password_reset_requested event:",
          evtErr.message,
        );
      }

      res.status(200).json({
        success: true,
        message:
          "If an account exists with this email, a password reset link has been sent",
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/reset-password
  // FIXED (CRIT-03): Use only JWT-based expiry validation for consistency
  resetPassword: async (req, res, next) => {
    try {
      const { token, newPassword } = req.body;

      if (!token || !newPassword) {
        return res.status(400).json({
          success: false,
          message: "Please provide token and new password",
        });
      }

      // Validate password strength using the active admin policy.
      const securitySettings = await getRuntimeSecuritySettings();
      const passwordValidation = validatePasswordStrength(newPassword, {
        minLength: securitySettings.passwordMinLength,
        complexityEnabled: securitySettings.passwordComplexity,
      });
      if (!passwordValidation.isValid) {
        return res.status(400).json({
          success: false,
          message: "Password does not meet requirements",
          errors: passwordValidation.errors,
        });
      }

      // CRIT-03 FIX: Verify reset token using JWT expiry only (single source of truth)
      // JWT expiry is set to 1h in forgotPassword - no redundant check needed
      let decoded;
      try {
        decoded = jwt.verify(
          token,
          process.env.JWT_RESET_SECRET || process.env.JWT_SECRET,
          { algorithms: ["HS256"] },
        );
      } catch (err) {
        // TokenExpiredError from JWT means token is definitively expired
        if (err.name === "TokenExpiredError") {
          return res.status(400).json({
            success: false,
            message: "Reset token has expired",
          });
        }
        return res.status(400).json({
          success: false,
          message: "Invalid or expired reset token",
        });
      }

      // Validate token type to prevent token reuse for other purposes
      if (decoded.type !== "password-reset") {
        return res.status(400).json({
          success: false,
          message: "Invalid reset token",
        });
      }

      // Single-use enforcement (fail-closed, atomic): claim the jti so
      // concurrent replays cannot both succeed. Tokens without a jti predate
      // single-use issuance and are rejected. Redis is tried first (SET NX EX);
      // when Redis is unavailable or errors, a DB-backed fallback table
      // (password_reset_used_tokens) is authoritative so password recovery does
      // not hard-depend on Redis. Only if BOTH stores fail do we 503.
      if (!decoded.jti) {
        return res.status(400).json({
          success: false,
          message: "Invalid reset token",
        });
      }
      const claimResetJtiDb = async (jti) => {
        await dbHelpers.pool.query(
          `CREATE TABLE IF NOT EXISTS password_reset_used_tokens (
             jti TEXT PRIMARY KEY,
             used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
           )`,
        );
        const inserted = await dbHelpers.pool.query(
          `INSERT INTO password_reset_used_tokens (jti) VALUES ($1)
           ON CONFLICT (jti) DO NOTHING RETURNING jti`,
          [String(jti)],
        );
        return inserted.rows.length > 0;
      };
      let redis = null;
      try {
        const { getRedisClient } =
          await import("../../infrastructure/cache/redisClient.js");
        redis = getRedisClient();
      } catch {
        redis = null;
      }
      let claimed = null;
      let redisErrored = false;
      if (redis && redis.status === "ready") {
        try {
          claimed = await redis.set(
            `used_jti:${decoded.jti}`,
            "1",
            "EX",
            3600,
            "NX",
          );
        } catch {
          redisErrored = true;
          claimed = null;
        }
      } else {
        redisErrored = true;
      }
      if (claimed !== "OK") {
        if (claimed === null && redisErrored) {
          // Redis unavailable — fall back to DB-backed single-use claim.
          try {
            const dbClaimed = await claimResetJtiDb(decoded.jti);
            if (!dbClaimed) {
              return res.status(400).json({
                success: false,
                message: "Reset token has already been used",
              });
            }
          } catch {
            return res.status(503).json({
              success: false,
              message:
                "Password reset is temporarily unavailable. Please try again later.",
              code: "RESET_UNAVAILABLE",
            });
          }
        } else {
          // Redis authoritatively reports the jti already used.
          return res.status(400).json({
            success: false,
            message: "Reset token has already been used",
          });
        }
      } else {
        // Redis claim succeeded — best-effort mirror into DB so a later
        // Redis outage cannot resurrect this jti via the DB fallback path.
        claimResetJtiDb(decoded.jti).catch(() => {});
      }

      // Find user — JWT expiry is the single source of truth for token validity
      const user = await dbHelpers.findById("users", decoded.id);
      if (!user) {
        return res.status(400).json({
          success: false,
          message: "User not found",
        });
      }

      // Hash new password
      const salt = await bcrypt.genSalt(BCRYPT_SALT_ROUNDS);
      const hashedPassword = await bcrypt.hash(newPassword, salt);

      // Update user password
      await dbHelpers.updateById("users", user._id || user.id, {
        password: hashedPassword,
        updatedAt: new Date().toISOString(),
      });

      // Revoke all other sessions on password reset: bump refresh_token_version
      // (invalidates outstanding refresh tokens) and deactivate user_sessions.
      // Uses dbHelpers.pool (bare `pool` is not in scope here — a previous
      // ReferenceError was swallowed by the empty catch and silently skipped
      // revocation).
      try {
        await dbHelpers.pool.query(
          "UPDATE users SET refresh_token_version = COALESCE(refresh_token_version, 0) + 1 WHERE id = $1",
          [String(user._id || user.id)],
        );
      } catch (revokeErr) {
        logger.warn(
          "[Auth] Password-reset version bump failed:",
          revokeErr.message,
        );
      }
      try {
        await dbHelpers.pool.query(
          "UPDATE user_sessions SET is_active = false WHERE user_id = $1",
          [String(user._id || user.id)],
        );
      } catch (revokeErr) {
        logger.warn(
          "[Auth] Password-reset session revocation failed:",
          revokeErr.message,
        );
      }
      // H2 FIX: close the L1 cache window — evict every session of this user
      // from the session cache (DB rows above are dead but cached copies
      // would stay "active" until TTL) and evict the cached user row whose
      // refresh_token_version was just bumped. Best-effort.
      try {
        const sessRows = await dbHelpers.pool.query(
          "SELECT session_id FROM user_sessions WHERE user_id = $1",
          [String(user._id || user.id)],
        );
        for (const r of sessRows.rows || []) {
          if (r?.session_id) {
            try {
              await invalidateSessionCache(r.session_id);
            } catch (cacheErr) {
              logger.warn(
                "[Auth] invalidateSessionCache failed:",
                cacheErr?.message,
              );
            }
          }
        }
      } catch (sessErr) {
        // Best-effort: session rows are dead in the DB; only cached copies linger.
        logger.warn(
          "[Auth] password-reset session cache sweep failed:",
          sessErr?.message,
        );
      }
      try {
        await invalidateUserCache(user._id || user.id);
      } catch (cacheErr) {
        logger.warn("[Auth] invalidateUserCache failed:", cacheErr?.message);
      }

      try {
        await messageBroker.publish("user.password_changed", {
          email: user.email,
        });
      } catch (evtErr) {
        logger.warn(
          "Failed to publish user.password_changed event:",
          evtErr.message,
        );
      }

      // jti was claimed atomically (SET NX EX) before the password update,
      // so no post-update marking is needed — the token is already single-use.

      // M5 FIX: destroy any CSRF token bound to a presented access token so
      // post-reset requests cannot replay it. Best-effort (reset is usually
      // unauthenticated, so there is often no token — guarded).
      {
        const maybeToken = req.authToken || req.cookies?.token;
        if (maybeToken) {
          try {
            await deleteCsrfToken(maybeToken);
          } catch (csrfErr) {
            logger.warn("[Auth] deleteCsrfToken failed:", csrfErr?.message);
          }
        }
      }

      // Clear any existing auth cookies for security
      clearAuthCookies(res);

      res.status(200).json({
        success: true,
        message: "Password reset successful",
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/change-password
  changePassword: async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body;

      if (!currentPassword || !newPassword) {
        return res.status(400).json({
          success: false,
          message: "Current password and new password are required",
        });
      }

      const securitySettings = await getRuntimeSecuritySettings();
      const passwordValidation = validatePasswordStrength(newPassword, {
        minLength: securitySettings.passwordMinLength,
        complexityEnabled: securitySettings.passwordComplexity,
      });
      if (!passwordValidation.isValid) {
        return res.status(400).json({
          success: false,
          message: "Password does not meet requirements",
          errors: passwordValidation.errors,
        });
      }

      const user = await dbHelpers.findById("users", req.user.id);

      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      // `password` is stripped from generic reads; fetch it explicitly.
      const { pool } =
        await import("../../infrastructure/database/postgres-helpers.js");
      const pwResult = await pool.query(
        "SELECT password FROM users WHERE id = $1",
        [String(user._id || user.id)],
      );
      const currentHash = pwResult.rows[0]?.password;
      if (!currentHash) {
        return res.status(401).json({
          success: false,
          message: "Current password is incorrect",
        });
      }
      const isPasswordValid = await bcrypt.compare(
        currentPassword,
        currentHash,
      );
      if (!isPasswordValid) {
        return res.status(401).json({
          success: false,
          message: "Current password is incorrect",
        });
      }

      const salt = await bcrypt.genSalt(BCRYPT_SALT_ROUNDS);
      const hashedPassword = await bcrypt.hash(newPassword, salt);

      await dbHelpers.updateById("users", user._id || user.id, {
        password: hashedPassword,
        updatedAt: new Date().toISOString(),
      });

      // Revoke other sessions on password change: bump refresh_token_version and
      // deactivate all user_sessions except the current one (forces re-login elsewhere).
      // NOTE (M1/M2 token versioning, accepted limitation): outstanding ACCESS
      // JWTs are stateless and carry no version claim, so they cannot be
      // revoked at the moment of this bump — they remain valid until expiry.
      // Exposure is bounded: every other session row is deactivated above and
      // every outstanding REFRESH token dies on its next use (version mismatch
      // → 401), so rotation/replay is impossible after the access-token TTL.
      const changeUserIdStr = String(user._id || user.id);
      const changeSessionId = req.user?.sessionId
        ? String(req.user.sessionId)
        : null;
      let otherSessionIds = [];
      try {
        const { pool: revokePool } =
          await import("../../infrastructure/database/postgres-helpers.js");
        // H2 FIX: capture the other active session ids BEFORE deactivation so
        // their L1-cached copies can be evicted below (the UPDATE alone leaves
        // cached "active" copies alive until TTL — the L1 window).
        if (changeSessionId) {
          try {
            const others = await revokePool.query(
              "SELECT session_id FROM user_sessions WHERE user_id = $1 AND is_active = true AND session_id != $2",
              [changeUserIdStr, changeSessionId],
            );
            otherSessionIds = (others.rows || [])
              .map((r) => r?.session_id)
              .filter(Boolean);
          } catch (listErr) {
            // Non-fatal: the UPDATE below still revokes; only cache eviction is skipped.
            logger.warn(
              "[Auth] listing sessions for eviction failed:",
              listErr?.message,
            );
          }
        }
        await revokePool
          .query(
            "UPDATE users SET refresh_token_version = COALESCE(refresh_token_version, 0) + 1 WHERE id = $1",
            [changeUserIdStr],
          )
          .catch(() => {});
        if (changeSessionId) {
          await revokePool
            .query(
              "UPDATE user_sessions SET is_active = false WHERE user_id = $1 AND session_id != $2",
              [changeUserIdStr, changeSessionId],
            )
            .catch(() => {});
        } else {
          await revokePool
            .query(
              "UPDATE user_sessions SET is_active = false WHERE user_id = $1",
              [changeUserIdStr],
            )
            .catch(() => {});
        }
      } catch (revokeErr) {
        // Non-fatal: password is already changed; refresh tokens may linger until expiry.
        logger.warn(
          "[Auth] password-change token revocation failed:",
          revokeErr?.message,
        );
      }
      // H2 FIX: evict revoked sessions + the stale cached user row (its
      // refresh_token_version just changed). Best-effort.
      for (const sid of otherSessionIds) {
        try {
          await invalidateSessionCache(sid);
        } catch (cacheErr) {
          logger.warn(
            "[Auth] invalidateSessionCache failed:",
            cacheErr?.message,
          );
        }
      }
      try {
        await invalidateUserCache(user._id || user.id);
      } catch (cacheErr) {
        logger.warn("[Auth] invalidateUserCache failed:", cacheErr?.message);
      }

      try {
        await messageBroker.publish("user.password_changed", {
          email: user.email,
        });
      } catch (evtErr) {
        logger.warn(
          "Failed to publish user.password_changed event:",
          evtErr.message,
        );
      }

      auditAuth(req, {
        action: "password_change",
        detail: { sessionId: req.user?.sessionId },
        userId: req.user.id,
        sessionId: req.user?.sessionId,
      });

      // M1/M2 FIX: the version bump above kills the CURRENT session's refresh
      // token too (it was signed with the old version). Instead of leaving
      // this session dead ("sign in again"), RE-ISSUE its refresh token with
      // the new version so the password-changer stays signed in while every
      // OTHER device is forced to re-login. Legacy tokens with no sessionId
      // keep the old kill-all + clear-cookies behavior (no session to rebind).
      if (changeSessionId) {
        const verRow = await dbHelpers.pool
          .query("SELECT refresh_token_version FROM users WHERE id = $1", [
            changeUserIdStr,
          ])
          .catch(() => null);
        const newVersion = verRow?.rows?.[0]?.refresh_token_version ?? 0;
        const newAccessToken = generateToken(user._id || user.id, user.role, {
          claims: { sessionId: changeSessionId, rememberMe: false },
        });
        const newRefreshToken = generateToken(user._id || user.id, user.role, {
          secret: getRefreshSecret(),
          expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
          claims: {
            refreshTokenVersion: newVersion,
            rememberMe: false,
            sessionId: changeSessionId,
          },
        });
        try {
          await rotateSessionRefreshHash(changeSessionId, newRefreshToken);
        } catch (rotErr) {
          logger.warn(
            "[Auth] Change-password refresh re-issue failed:",
            rotErr.message,
          );
        }
        setAuthCookies(res, {
          token: newAccessToken,
          refreshToken: newRefreshToken,
          rememberMe: false,
        });
        // M5 FIX: drop the CSRF bound to the old access token, bind a fresh
        // one to the re-issued token. Best-effort.
        if (req.authToken) {
          try {
            await deleteCsrfToken(req.authToken);
          } catch (csrfErr) {
            logger.warn("[Auth] deleteCsrfToken failed:", csrfErr?.message);
          }
        }
        const newCsrfToken = generateCsrfToken();
        try {
          await storeCsrfToken(newAccessToken, newCsrfToken);
        } catch (csrfErr) {
          logger.warn("[Auth] storeCsrfToken failed:", csrfErr?.message);
        }
        setCsrfCookie(res, newCsrfToken);
        return res.status(200).json({
          success: true,
          message:
            "Password updated successfully. Other devices have been signed out.",
          data: {
            ...bearerSessionFields(req, newAccessToken, newRefreshToken),
            csrfToken: newCsrfToken,
            sessionId: changeSessionId,
          },
        });
      }

      // M5 FIX (legacy no-session path): destroy any CSRF bound to a
      // presented token before clearing cookies. Best-effort.
      if (req.authToken) {
        try {
          await deleteCsrfToken(req.authToken);
        } catch (csrfErr) {
          logger.warn("[Auth] deleteCsrfToken failed:", csrfErr?.message);
        }
      }
      clearAuthCookies(res);

      res.status(200).json({
        success: true,
        message: "Password updated successfully. Please sign in again.",
      });
    } catch (error) {
      next(error);
    }
  },

  // GET /api/auth/verify-email/:token, GET /api/auth/verify-email?token=..., POST /api/auth/verify-email
  verifyEmail: async (req, res, next) => {
    try {
      const token = req.params.token || req.query?.token || req.body?.token;

      if (!token) {
        return res.status(400).json({
          success: false,
          message: "Verification token is required",
        });
      }

      // Verify token — same isolated secret as the signer (resendVerification).
      let decoded;
      try {
        decoded = jwt.verify(
          token,
          process.env.JWT_RESET_SECRET || process.env.JWT_SECRET,
          {
            algorithms: ["HS256"],
          },
        );
      } catch {
        return res.status(400).json({
          success: false,
          message: "Invalid or expired verification token",
        });
      }

      if (decoded.type !== "email-verification") {
        return res.status(400).json({
          success: false,
          message: "Invalid token type",
        });
      }

      // Single-use enforcement (fail-closed, atomic), mirroring resetPassword.
      // Verification tokens are valid for 24h, matching the signer TTL below.
      if (!decoded.jti) {
        return res.status(400).json({
          success: false,
          message: "Invalid verification token",
        });
      }
      let verifyRedis = null;
      try {
        const { getRedisClient } =
          await import("../../infrastructure/cache/redisClient.js");
        verifyRedis = getRedisClient();
      } catch {
        verifyRedis = null;
      }
      // L9: verifyEmail is Redis-only by design (atomic SET NX EX single-use
      // claim; no DB fallback table is wired here, unlike resetPassword) —
      // fail closed with 503 + machine-readable VERIFY_UNAVAILABLE so clients
      // can retry; no behavior change.
      if (!verifyRedis || verifyRedis.status !== "ready") {
        return res.status(503).json({
          success: false,
          message:
            "Email verification is temporarily unavailable. Please try again later.",
          code: "VERIFY_UNAVAILABLE",
        });
      }
      let verifyClaimed = null;
      try {
        verifyClaimed = await verifyRedis.set(
          `used_jti:${decoded.jti}`,
          "1",
          "EX",
          86400,
          "NX",
        );
      } catch {
        return res.status(503).json({
          success: false,
          message:
            "Email verification is temporarily unavailable. Please try again later.",
          code: "VERIFY_UNAVAILABLE",
        });
      }
      if (verifyClaimed !== "OK") {
        return res.status(400).json({
          success: false,
          message: "Verification token has already been used",
        });
      }

      // Find user
      const user = await dbHelpers.findById("users", decoded.id);
      if (!user) {
        return res.status(400).json({
          success: false,
          message: "User not found",
        });
      }

      if (user.isEmailVerified) {
        return res.status(200).json({
          success: true,
          message: "Email is already verified",
        });
      }

      // Update user
      await dbHelpers.updateById("users", user._id || user.id, {
        isEmailVerified: true,
        emailVerificationToken: null,
        updatedAt: new Date().toISOString(),
      });

      res.status(200).json({
        success: true,
        message: "Email verified successfully",
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/resend-verification
  resendVerification: async (req, res, next) => {
    try {
      const { email } = req.body;

      if (!email) {
        return res.status(400).json({
          success: false,
          message: "Please provide an email address",
        });
      }

      const user = await dbHelpers.findOne("users", {
        email: String(email).toLowerCase().trim(),
      });
      if (!user) {
        // Don't reveal whether the account exists
        return res.status(200).json({
          success: true,
          message:
            "If an account exists with this email, a verification email has been sent",
        });
      }

      if (user.isEmailVerified) {
        return res.status(200).json({
          success: true,
          message: "This email is already verified",
        });
      }

      // Generate a fresh email-verification token (isolated secret, like forgotPassword)
      // jti enables atomic single-use enforcement in verifyEmail.
      const verificationToken = jwt.sign(
        {
          id: user._id || user.id,
          type: "email-verification",
          jti: crypto.randomUUID(),
        },
        process.env.JWT_RESET_SECRET || process.env.JWT_SECRET,
        { expiresIn: "24h" },
      );

      const sendResult = await sendVerificationEmail(
        user.email,
        user.name,
        verificationToken,
      );

      if (sendResult && sendResult.success === false) {
        return res.status(502).json({
          success: false,
          message: "Failed to send verification email. Please try again later.",
        });
      }

      res.status(200).json({
        success: true,
        message: "Verification email sent. Please check your inbox.",
      });
    } catch (error) {
      next(error);
    }
  },

  // GET /api/auth/2fa/status — current 2FA enrollment status for the user
  // Returns per-user `enabled` + global `globalEnabled` (admin toggle `security.twoFactorAuth`)
  // so frontend can hide enrollment UI when admin has disabled 2FA globally.
  getTwoFactorStatus: async (req, res, next) => {
    try {
      const [result, securitySettings] = await Promise.all([
        dbHelpers.pool.query(
          "SELECT enabled, backup_codes FROM two_factor_secrets WHERE user_id = $1",
          [String(req.user.id)],
        ),
        getRuntimeSecuritySettings(),
      ]);
      const row = result.rows[0];
      res.json({
        success: true,
        data: {
          enabled: row ? Boolean(row.enabled) : false,
          // L3: consumed backup codes are nulled in place (see login2FA) —
          // count only non-null codes so the client sees remaining codes.
          backupCodesCount: Array.isArray(row?.backup_codes)
            ? row.backup_codes.filter((c) => c != null).length
            : 0,
          globalEnabled: Boolean(securitySettings.twoFactorAuth),
        },
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/2fa/enroll — generate a new TOTP secret (not yet enabled)
  // Blocked when admin has disabled global toggle `security.twoFactorAuth` so
  // students don't see enrollment UI and can't enroll when feature is off.
  enrollTwoFactor: async (req, res, next) => {
    try {
      const securitySettings = await getRuntimeSecuritySettings();
      if (!securitySettings.twoFactorAuth) {
        return res.status(403).json({
          success: false,
          message:
            "Two-factor authentication is currently disabled by administrator",
          code: "TWOFA_GLOBALLY_DISABLED",
        });
      }
      // Require current-password confirmation before issuing a new TOTP secret.
      const { currentPassword } = req.body || {};
      if (!currentPassword) {
        return res.status(401).json({
          success: false,
          message: "Current password is required to enroll 2FA",
        });
      }
      try {
        const { pool: pwPool } =
          await import("../../infrastructure/database/postgres-helpers.js");
        const pwRow = await pwPool.query(
          "SELECT password FROM users WHERE id = $1",
          [String(req.user.id)],
        );
        const hash = pwRow.rows[0]?.password;
        if (!hash || !(await bcrypt.compare(String(currentPassword), hash))) {
          return res.status(401).json({
            success: false,
            message: "Current password is incorrect",
          });
        }
      } catch {
        return res.status(503).json({
          success: false,
          message: "Unable to verify password. Please try again.",
        });
      }
      // If 2FA is already enabled, require valid existing TOTP/backup code
      // alongside currentPassword before overwriting the secret/backup codes.
      const existing2fa = await dbHelpers.pool.query(
        "SELECT secret, backup_codes, enabled FROM two_factor_secrets WHERE user_id = $1",
        [String(req.user.id)],
      );
      const existing2faRow = existing2fa.rows[0];
      if (existing2faRow?.enabled) {
        const { token: confirmTotp, backupCode } = req.body || {};
        let secondFactorOk = false;
        if (confirmTotp && existing2faRow.secret) {
          try {
            secondFactorOk = twoFactorService.verifyTOTP(
              String(confirmTotp),
              existing2faRow.secret,
            );
          } catch {
            secondFactorOk = false;
          }
        }
        if (!secondFactorOk && backupCode) {
          const parsedCodes = Array.isArray(existing2faRow.backup_codes)
            ? existing2faRow.backup_codes
            : JSON.parse(existing2faRow.backup_codes || "[]");
          const matchIdx = await twoFactorService.verifyBackupCode(
            String(backupCode),
            parsedCodes,
          );
          if (matchIdx >= 0) secondFactorOk = true;
        }
        if (!secondFactorOk) {
          return res.status(401).json({
            success: false,
            code: "TWOFA_REQUIRED",
            message:
              "Valid TOTP or backup code is required to replace an active 2FA enrollment",
          });
        }
      }

      const secret = twoFactorService.generateSecret();
      const otpauthUri = twoFactorService.buildOtpauthUri(
        secret,
        req.user.email,
      );
      await dbHelpers.pool.query(
        `INSERT INTO two_factor_secrets (user_id, secret, backup_codes, enabled, enrolled_at)
         VALUES ($1, $2, '[]'::jsonb, false, NOW())
         ON CONFLICT (user_id) DO UPDATE
           SET secret = EXCLUDED.secret,
               backup_codes = '[]'::jsonb,
               enabled = false,
               enrolled_at = NOW()`,
        [String(req.user.id), secret],
      );
      auditAuth(req, {
        action: "2fa_enroll",
        detail: { sessionId: req.user?.sessionId },
        userId: req.user.id,
        sessionId: req.user?.sessionId,
      });
      res.status(200).json({
        success: true,
        data: { secret, otpauthUri },
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/2fa/verify — verify a TOTP code and enable 2FA.
  // Requires the current password ALONGSIDE the TOTP code so a hijacked
  // session alone cannot enroll a second factor.
  verifyTwoFactor: async (req, res, next) => {
    try {
      const { token, currentPassword } = req.body;
      if (!token) {
        return res
          .status(400)
          .json({ success: false, message: "Verification code is required" });
      }
      if (!currentPassword) {
        return res.status(401).json({
          success: false,
          message: "Current password is required to enable 2FA",
        });
      }
      try {
        const { pool: pwPool } =
          await import("../../infrastructure/database/postgres-helpers.js");
        const pwRow = await pwPool.query(
          "SELECT password FROM users WHERE id = $1",
          [String(req.user.id)],
        );
        const hash = pwRow.rows[0]?.password;
        if (!hash || !(await bcrypt.compare(String(currentPassword), hash))) {
          return res.status(401).json({
            success: false,
            message: "Current password is incorrect",
          });
        }
      } catch {
        return res.status(503).json({
          success: false,
          message: "Unable to verify password. Please try again.",
        });
      }
      const result = await dbHelpers.pool.query(
        "SELECT secret FROM two_factor_secrets WHERE user_id = $1",
        [String(req.user.id)],
      );
      const row = result.rows[0];
      if (!row) {
        return res
          .status(404)
          .json({ success: false, message: "No 2FA enrollment in progress" });
      }
      const isValid = twoFactorService.verifyTOTP(token, row.secret);
      if (!isValid) {
        const ipAddress = getClientIp(req);
        // L2/L6: never skip lockout counting when email is missing — mirror
        // the login2FA fallback key shape so the bucket stays keyed per user.
        const failEmail =
          req.user?.email || `2fa-user-${String(req.user?.id)}@unknown.local`;
        await recordLoginAttempt(
          failEmail,
          ipAddress,
          false,
          req.headers["user-agent"],
        );
        return res
          .status(401)
          .json({ success: false, message: "Invalid verification code" });
      }
      const backupCodes = twoFactorService.generateBackupCodes();
      const hashed = await twoFactorService.hashBackupCodes(backupCodes);
      await dbHelpers.pool.query(
        "UPDATE two_factor_secrets SET enabled = true, backup_codes = $1 WHERE user_id = $2",
        [JSON.stringify(hashed), String(req.user.id)],
      );
      auditAuth(req, {
        action: "2fa_enabled",
        detail: { sessionId: req.user?.sessionId },
        userId: req.user.id,
        sessionId: req.user?.sessionId,
      });
      res.status(200).json({
        success: true,
        message: "Two-factor authentication enabled",
        data: { backupCodes },
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/2fa/backup-codes/regenerate — rotate backup codes
  regenerateTwoFactorBackupCodes: async (req, res, next) => {
    try {
      const result = await dbHelpers.pool.query(
        "SELECT enabled, secret FROM two_factor_secrets WHERE user_id = $1",
        [String(req.user.id)],
      );
      const row = result.rows[0];
      if (!row || !row.enabled) {
        return res.status(400).json({
          success: false,
          message: "Two-factor authentication is not enabled",
        });
      }
      // Require current-password OR TOTP confirmation before rotating codes.
      const { currentPassword, token: confirmTotp } = req.body || {};
      let confirmed = false;
      if (currentPassword) {
        try {
          const pwRow = await dbHelpers.pool.query(
            "SELECT password FROM users WHERE id = $1",
            [String(req.user.id)],
          );
          const hash = pwRow.rows[0]?.password;
          if (hash && (await bcrypt.compare(String(currentPassword), hash)))
            confirmed = true;
        } catch (pwErr) {
          // Non-fatal: falls through to the TOTP check below.
          logger.warn(
            "[Auth] backup-codes password confirmation failed:",
            pwErr?.message,
          );
        }
      }
      if (!confirmed && confirmTotp && row.secret) {
        try {
          confirmed = twoFactorService.verifyTOTP(
            String(confirmTotp),
            row.secret,
          );
        } catch (totpErr) {
          // Non-fatal: a malformed code simply stays unconfirmed.
          logger.warn(
            "[Auth] backup-codes TOTP confirmation failed:",
            totpErr?.message,
          );
        }
      }
      if (!confirmed) {
        return res.status(401).json({
          success: false,
          message:
            "Current password or valid TOTP code is required to regenerate backup codes",
        });
      }
      const backupCodes = twoFactorService.generateBackupCodes();
      const hashed = await twoFactorService.hashBackupCodes(backupCodes);
      await dbHelpers.pool.query(
        "UPDATE two_factor_secrets SET backup_codes = $1 WHERE user_id = $2",
        [JSON.stringify(hashed), String(req.user.id)],
      );
      auditAuth(req, {
        action: "2fa_backup_codes_regenerated",
        detail: { sessionId: req.user?.sessionId },
        userId: req.user.id,
        sessionId: req.user?.sessionId,
      });
      res.status(200).json({
        success: true,
        message: "Backup codes regenerated",
        data: { backupCodes },
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/2fa/disable — turn off 2FA for the user
  disableTwoFactor: async (req, res, next) => {
    try {
      const existing = await dbHelpers.pool.query(
        "SELECT secret, backup_codes, enabled FROM two_factor_secrets WHERE user_id = $1",
        [String(req.user.id)],
      );
      const existingRow = existing.rows[0];
      if (existingRow?.enabled) {
        const {
          currentPassword,
          token: confirmTotp,
          backupCode,
        } = req.body || {};
        let totpConfirmed = false;
        if (confirmTotp && existingRow.secret) {
          try {
            totpConfirmed = twoFactorService.verifyTOTP(
              String(confirmTotp),
              existingRow.secret,
            );
          } catch (totpErr) {
            logger.warn(
              "[Auth] disable-2FA TOTP confirmation failed:",
              totpErr?.message,
            );
          }
        }
        if (!totpConfirmed && backupCode) {
          const parsedCodes = Array.isArray(existingRow.backup_codes)
            ? existingRow.backup_codes
            : JSON.parse(existingRow.backup_codes || "[]");
          const matchIdx = await twoFactorService.verifyBackupCode(
            String(backupCode),
            parsedCodes,
          );
          if (matchIdx >= 0) totpConfirmed = true;
        }
        if (!totpConfirmed) {
          return res.status(401).json({
            success: false,
            code: "TWOFA_REQUIRED",
            message: "Valid TOTP or backup code is required to disable 2FA",
          });
        }
        const pwRow = await dbHelpers.pool.query(
          "SELECT password FROM users WHERE id = $1",
          [String(req.user.id)],
        );
        const hash = pwRow.rows[0]?.password;
        if (hash) {
          if (
            !currentPassword ||
            !(await bcrypt.compare(String(currentPassword), hash))
          ) {
            return res.status(401).json({
              success: false,
              message: "Current password is required to disable 2FA",
            });
          }
        }
      }
      await dbHelpers.pool.query(
        "DELETE FROM two_factor_secrets WHERE user_id = $1",
        [String(req.user.id)],
      );
      auditAuth(req, {
        action: "2fa_disabled",
        detail: { sessionId: req.user?.sessionId },
        userId: req.user.id,
        sessionId: req.user?.sessionId,
      });
      res.status(200).json({
        success: true,
        message: "Two-factor authentication disabled",
      });
    } catch (error) {
      next(error);
    }
  },

  // POST /api/auth/login/2fa — complete login after TOTP verification
  login2FA: async (req, res, next) => {
    try {
      const { tempToken, token: totpCode, backupCode } = req.body;
      const ipAddress = getClientIp(req);
      const userAgent = req.headers["user-agent"];

      if (!tempToken) {
        return res
          .status(400)
          .json({ success: false, message: "Temporary token is required" });
      }
      if (!totpCode && !backupCode) {
        return res.status(400).json({
          success: false,
          message: "TOTP code or backup code is required",
        });
      }

      // Verify the temp token — use dedicated 2FA secret (falls back to JWT_SECRET)
      let decoded;
      try {
        decoded = jwt.verify(
          tempToken,
          process.env.JWT_2FA_SECRET || process.env.JWT_SECRET,
          { algorithms: ["HS256"] },
        );
      } catch {
        return res.status(401).json({
          success: false,
          message: "Temporary token expired or invalid",
        });
      }

      if (decoded.type !== "2fa-pending") {
        return res
          .status(401)
          .json({ success: false, message: "Invalid token type" });
      }

      const userId = decoded.userId;

      return await runWithRequestIdentity({ userId }, async () => {
        // Check per-account lockout before verifying TOTP/backup code
        const lockUser = await dbHelpers.findById("users", userId);
        const lockEmail =
          lockUser?.email || `2fa-user-${String(userId)}@unknown.local`;
        const lockStatus = await checkAccountLockout(lockEmail, ipAddress);
        if (lockStatus.locked) {
          return res.status(429).json({
            success: false,
            code: "ACCOUNT_LOCKED",
            message: `Account temporarily locked. Please try again in ${lockStatus.lockoutMinutes} minutes.`,
            retryAfter: lockStatus.lockoutMinutes * 60,
          });
        }

        // Fetch 2FA secret and backup codes
        const { pool } =
          await import("../../infrastructure/database/postgres-helpers.js");
        const tfRow = await pool.query(
          "SELECT secret, backup_codes FROM two_factor_secrets WHERE user_id = $1 AND enabled = true",
          [String(userId)],
        );
        if (tfRow.rows.length === 0) {
          return res.status(400).json({
            success: false,
            message: "2FA is not enabled for this user",
          });
        }

        const { secret, backup_codes: storedBackupCodes } = tfRow.rows[0];
        let verified = false;
        let matchedBackup = null;

        if (totpCode) {
          verified = twoFactorService.verifyTOTP(totpCode, secret);
        } else if (backupCode) {
          const parsedCodes = Array.isArray(storedBackupCodes)
            ? storedBackupCodes
            : JSON.parse(storedBackupCodes || "[]");
          const matchIdx = await twoFactorService.verifyBackupCode(
            backupCode,
            parsedCodes,
          );
          if (matchIdx >= 0) {
            verified = true;
            matchedBackup = { index: matchIdx, hash: parsedCodes[matchIdx] };
          }
        }

        if (!verified) {
          // Use the temp-token user id for lockout counting (never null email —
          // recordLoginAttempt(null) throws on toLowerCase and skips lockout).
          try {
            const failUser = await dbHelpers.findById("users", userId);
            const failEmail =
              failUser?.email || `2fa-user-${String(userId)}@unknown.local`;
            await recordLoginAttempt(failEmail, ipAddress, false, userAgent);
          } catch (lockErr) {
            // Non-fatal: the 401 below still denies; only lockout counting is skipped.
            logger.warn(
              "[Auth] 2FA lockout attempt recording failed:",
              lockErr?.message,
            );
          }
          return res
            .status(401)
            .json({ success: false, message: "Invalid verification code" });
        }

        if (
          !(await consumeTwoFactorProof(
            userId,
            tempToken,
            totpCode || backupCode,
            decoded.exp,
          ))
        ) {
          return res.status(401).json({
            success: false,
            message: "Verification code or temporary token already used",
          });
        }

        if (matchedBackup) {
          const consumed = await pool.query(
            `UPDATE two_factor_secrets
             SET backup_codes = jsonb_set(backup_codes, ARRAY[$2::text], 'null'::jsonb, false)
             WHERE user_id = $1 AND enabled AND backup_codes->>($2::int) = $3`,
            [String(userId), matchedBackup.index, matchedBackup.hash],
          );
          if (consumed.rowCount !== 1) {
            return res
              .status(401)
              .json({ success: false, message: "Invalid verification code" });
          }
        }

        // 2FA passed — complete the standard login flow
        const user = await dbHelpers.findOne("users", { id: userId });
        if (!user) {
          return res
            .status(404)
            .json({ success: false, message: "User not found" });
        }

        // SESSION-SEC: Session limit enforcement (same as standard login)
        // Single admin tier unlimited by default; free=1, pro=3. Explicit session_limit overrides.
        let sessionLimit = 1;
        if (user.role === ROLES.ADMIN) {
          sessionLimit = Infinity;
          if (user.session_limit !== null && user.session_limit !== undefined) {
            sessionLimit = user.session_limit;
            if (sessionLimit === null) sessionLimit = Infinity;
          }
        } else if (
          user.session_limit !== null &&
          user.session_limit !== undefined
        ) {
          sessionLimit = user.session_limit;
        } else if (user.isProUser) {
          sessionLimit = 3;
        }

        try {
          let client;
          try {
            client = await pool.connect();
            await client.query("BEGIN");
            // Lock user sessions to prevent TOCTOU race (same as standard login)
            await client.query(
              `SELECT 1 FROM user_sessions WHERE user_id = $1 FOR UPDATE`,
              [String(userId)],
            );
            const activeResult = await client.query(
              `SELECT session_id FROM user_sessions
               WHERE user_id = $1 AND is_active = true
               ORDER BY last_active DESC`,
              [String(userId)],
            );
            const twoFaLimitNum = Number(sessionLimit);
            if (
              Number.isFinite(twoFaLimitNum) &&
              activeResult.rows.length >= twoFaLimitNum
            ) {
              const keepCount = twoFaLimitNum - 1;
              const sessionsToRevoke = activeResult.rows.slice(
                Math.max(0, keepCount),
              );
              if (sessionsToRevoke.length > 0) {
                const revokeIds = sessionsToRevoke.map((s) => s.session_id);
                // Revoke on THIS client, then COMMIT — invalidateSession()
                // must run AFTER the commit because it issues its own UPDATE
                // on the pool; calling it inside the open transaction would
                // deadlock on the FOR UPDATE row locks held here.
                await client.query(
                  `UPDATE user_sessions SET is_active = false WHERE session_id = ANY($1)`,
                  [revokeIds],
                );
                await client.query("COMMIT");
                for (const row of sessionsToRevoke) {
                  await invalidateSession(
                    row.session_id,
                    "system:limit-enforcement",
                  );
                }
                logger.info(
                  `[Auth 2FA] Evicted ${sessionsToRevoke.length} session(s) for user ${userId} (limit: ${sessionLimit})`,
                );
              } else {
                await client.query("COMMIT");
              }
            } else {
              await client.query("COMMIT");
            }
          } catch (txErr) {
            await client?.query("ROLLBACK").catch(() => {});
            throw txErr;
          } finally {
            client?.release();
          }
        } catch (limitErr) {
          logger.error(
            "[Auth] 2FA session limit enforcement failed (fail-closed):",
            limitErr.message,
          );
          return res.status(503).json({
            success: false,
            code: "SESSION_LIMIT_CHECK_FAILED",
            message: "Unable to verify session limits. Please try again.",
          });
        }

        const rememberMe =
          req.body.rememberMe !== undefined
            ? Boolean(req.body.rememberMe)
            : Boolean(decoded.rememberMe);

        const sessionId = await captureSession(req, userId, "web");
        if (!sessionId) {
          return res.status(503).json({
            success: false,
            code: "SESSION_CREATION_FAILED",
            message: "Unable to establish a secure session. Please try again.",
          });
        }

        const accessToken = generateToken(userId, user.role, {
          claims: { ...(sessionId ? { sessionId } : {}), rememberMe },
        });
        const refreshToken = generateToken(userId, user.role, {
          secret: getRefreshSecret(),
          expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
          claims: {
            refreshTokenVersion:
              user.refreshTokenVersion ?? user.refresh_token_version ?? 0,
            rememberMe,
            ...(sessionId ? { sessionId } : {}),
          },
        });

        if (sessionId) {
          await setSessionRefreshHash(sessionId, refreshToken);
          await invalidateSessionCache(sessionId);
        }

        setAuthCookies(res, { token: accessToken, refreshToken, rememberMe });

        const csrfToken = generateCsrfToken();
        await storeCsrfToken(accessToken, csrfToken);
        setCsrfCookie(res, csrfToken);

        const userWithoutPassword = sanitizeUser(user);

        // Clear lockout attempts on 2FA success (mirrors standard login).
        try {
          if (user?.email) await clearLoginAttempts(user.email);
        } catch (clearErr) {
          // Non-fatal: stale lockout expires on its own.
          logger.warn("[Auth] clearLoginAttempts failed:", clearErr?.message);
        }

        res.status(200).json({
          success: true,
          message: "Login successful",
          data: {
            ...bearerSessionFields(req, accessToken, refreshToken),
            user: userWithoutPassword,
            sessionId,
            csrfToken,
            rememberMe,
          },
        });
      });
    } catch (error) {
      next(error);
    }
  },
};
