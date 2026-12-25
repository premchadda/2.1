import express from "express";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";

const router = express.Router();

router.use(protect);
router.use(admin);

// SECURITY: Never return raw secrets to the client (HIGH-05).
// Only keys ENDING in secret/password/token/api-key/cid are masked, so
// non-secrets like seoKeywords and passwordPolicy survive GET; masked
// placeholders must never be persisted on save.
const SENSITIVE_KEY_PATTERN = /(?:secret|password|token|api[_-]?key|cid)$/i;
const SECRET_MASK = "••••••••";

function coerceBoolean(value) {
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "1" || value === 1) return true;
  if (value === "false" || value === "0" || value === 0) return false;
  return value;
}

function maskSecrets(settings) {
  if (!settings || typeof settings !== "object") return settings;
  for (const [key, value] of Object.entries(settings)) {
    if (typeof value === "string" && value && SENSITIVE_KEY_PATTERN.test(key)) {
      settings[key] = SECRET_MASK;
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      maskSecrets(value);
    }
  }
  return settings;
}

function stripMaskedSecrets(payload) {
  for (const [key, value] of Object.entries(payload)) {
    if (typeof value === "string" && value.startsWith("••••")) {
      delete payload[key];
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      stripMaskedSecrets(value);
    }
  }
  return payload;
}

// ===== APP SETTINGS =====
router.get(
  "/settings",
  responseCache("admin-settings", 30),
  asyncHandler(async (req, res) => {
    const { getFullSettings } =
      await import("../../services/SettingsService.js");
    const settings = await getFullSettings();
    if (settings && settings.smtpPassword) {
      settings.smtpPassword = "••••••••";
    }
    if (settings && settings.smtp_password) {
      settings.smtp_password = "••••••••";
    }
    maskSecrets(settings);
    res.json({ success: true, data: settings });
  }),
);

router.put(
  "/settings",
  asyncHandler(async (req, res) => {
    const ALLOWED_SETTINGS_KEYS = [
      "siteName",
      "siteDescription",
      "siteUrl",
      "logoUrl",
      "faviconUrl",
      "smtpHost",
      "smtpPort",
      "smtpUsername",
      "smtpPassword",
      "smtpSecure",
      "fromEmail",
      "fromName",
      "razorpayKeyId",
      "razorpayKeySecret",
      "googleClientId",
      "googleClientSecret",
      "maintenanceMode",
      "allowRegistrations",
      "requireEmailVerification",
      "defaultRole",
      "maxLoginAttempts",
      "lockoutDuration",
      "seoTitle",
      "seoDescription",
      "seoKeywords",
      "analyticsTrackingId",
      "facebookPixelId",
      "contactEmail",
      "contactPhone",
      "supportUrl",
      "address",
      "socialLinks",
      "features",
      "maintenance",
      "comingSoon",
      "appearance",
      "security",
      "email",
      "payment",
      "notifications",
      "allowedEmailDomains",
    ];
    const allowedSettings = {};
    for (const key of ALLOWED_SETTINGS_KEYS) {
      const snakeKey = key.replace(/([A-Z])/g, "_$1").toLowerCase();
      const rawVal =
        req.body[key] !== undefined ? req.body[key] : req.body[snakeKey];
      if (rawVal !== undefined) {
        let value = rawVal;
        // Coerce string booleans so "false" never becomes truthy
        if (
          key === "maintenanceMode" ||
          key === "allowRegistrations" ||
          key === "requireEmailVerification"
        ) {
          value = coerceBoolean(value);
        }
        allowedSettings[key] = value;
      }
    }

    // SECURITY: Never persist masked placeholders as if they were secrets
    stripMaskedSecrets(allowedSettings);

    const { saveSettings } = await import("../../services/SettingsService.js");
    const updated = await saveSettings(allowedSettings);
    await Promise.allSettled([
      invalidateResponseCache("public-settings"),
      invalidateResponseCache("site-settings"),
      invalidateResponseCache("admin-settings"),
      invalidateResponseCache("public-stats-v2"),
    ]).catch(() => {});
    if (updated && updated.smtpPassword) {
      updated.smtpPassword = "••••••••";
    }
    if (updated && updated.smtp_password) {
      updated.smtp_password = "••••••••";
    }
    maskSecrets(updated);
    res.json({ success: true, data: updated });
  }),
);

// ===== TEST EMAIL ENDPOINT =====
router.post(
  "/settings/test-email",
  asyncHandler(async (req, res) => {
    const bodyHost = req.body.smtpHost ?? req.body.smtp_host;
    const bodyPort = req.body.smtpPort ?? req.body.smtp_port;
    const bodyUser = req.body.smtpUsername ?? req.body.smtp_username;
    const bodyPass = req.body.smtpPassword ?? req.body.smtp_password;
    const bodyFrom = req.body.fromEmail ?? req.body.from_email;
    const bodyFromName = req.body.fromName ?? req.body.from_name;
    const testTo = req.body.testTo ?? req.body.test_to;

    const { getFullSettings } =
      await import("../../services/SettingsService.js");
    const currentSettings = await getFullSettings();

    const emailConfig = currentSettings.email || {};
    // Body fields act as override (legacy admin.js shape) but stored settings + env remain fallback
    const smtpHost = bodyHost || process.env.SMTP_HOST || emailConfig.smtpHost;
    const smtpPort = bodyPort || process.env.SMTP_PORT || emailConfig.smtpPort;
    const smtpUsername =
      bodyUser || process.env.SMTP_USER || emailConfig.smtpUsername;
    const smtpPassword =
      bodyPass || process.env.SMTP_PASS || emailConfig.smtpPassword;
    const fromEmail =
      bodyFrom || process.env.SMTP_FROM_EMAIL || emailConfig.fromEmail;
    const fromName =
      bodyFromName ||
      process.env.SMTP_FROM_NAME ||
      emailConfig.fromName ||
      "Trstprep";

    if (
      !smtpHost ||
      !smtpPort ||
      !smtpUsername ||
      !smtpPassword ||
      !fromEmail
    ) {
      return res.status(400).json({
        success: false,
        message: "Configure SMTP in environment variables first",
      });
    }

    let nodemailer;
    try {
      nodemailer = await import("nodemailer");
    } catch {
      if (!smtpHost.includes(".") || smtpPort < 1 || smtpPort > 65535) {
        return res.status(400).json({
          success: false,
          message: "Invalid SMTP host or port",
        });
      }
      return res.json({
        success: true,
        data: {
          message: "SMTP configuration looks valid (nodemailer not installed)",
        },
      });
    }

    const portNum = Number(smtpPort) || 587;
    const transporter = nodemailer.default.createTransport({
      host: smtpHost,
      port: portNum,
      secure: portNum === 465,
      auth: { user: smtpUsername, pass: smtpPassword },
    });
    await transporter.verify();
    await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to: testTo || fromEmail,
      subject: "Trstprep Test Email",
      text: "This is a test email from Trstprep admin panel. If you received this, your SMTP configuration is correct.",
    });
    res.json({
      success: true,
      data: { message: "Test email sent successfully" },
    });
  }),
);

export default router;
