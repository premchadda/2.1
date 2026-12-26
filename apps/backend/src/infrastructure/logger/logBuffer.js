/**
 * In-Memory Ring Buffer & Real-Time Log Streaming Engine
 *
 * Captures structured logs, console output, HTTP access events, and system errors.
 * Provides real-time SSE event publishing and queryable history with automated redaction.
 */
import { EventEmitter } from "events";
import util from "util";

const MAX_BUFFER_SIZE = 10000;

// Keys that must be sanitized before storing in the log buffer
const SENSITIVE_PATTERNS = [
  /password["':\s=]+([^"'\s&,]+)/gi,
  /bearer\s+([a-zA-Z0-9_.-]+)/gi,
  /jwt["':\s=]+([^"'\s&,]+)/gi,
  /secret["':\s=]+([^"'\s&,]+)/gi,
  /token["':\s=]+([^"'\s&,]+)/gi,
  /authorization["':\s=]+([^"'\s&,]+)/gi,
  /cookie["':\s=]+([^"'\s&,]+)/gi,
  /api[_-]?key["':\s=]+([^"'\s&,]+)/gi,
  // JWT-shaped tokens anywhere in a string (e.g. a bare token in a URL path
  // such as /api/auth/verify-email/<jwt>). Captured as one group so the
  // generic key-prefix replacement below redacts the whole token.
  /(eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,})/g,
  // PII classes: phone numbers, emails, OTPs, national IDs — full redaction,
  // never partial (first/last chars of a phone/email still identify a person).
  /otp["':\s=]+([^"'\s&,]+)/gi,
  /(?:phone|mobile)["':\s=]+([^"'\s&,]+)/gi,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  /aadhaar?["':\s=]+([^"'\s&,]+)/gi,
  /\b\d{4}\s?\d{4}\s?\d{4}\b/g,
  // Mirror SENSITIVE_KEYS object-key set for string-log redaction (same semantics).
  /(pan|full[_-]?name|avatar(?:[_-]?url)?|razorpay(?:[_-]?key(?:[_-]?id|[_-]?secret)?)?|pgcrypto(?:[_-]?key)?|db[_-]?encryption[_-]?key|encryption[_-]?key)["':\s=]+([^"'\s&,]+)/gi,
];

// Every sensitive pattern above requires one of these literal prefixes,
// an @ sign, or a run of four digits. Only skip the full redaction passes
// when none can possibly match. The redaction patterns/order are unchanged.
const POSSIBLE_SENSITIVE = /password|bearer|jwt|secret|token|authorization|cookie|api[_-]?key|eyJ|otp|phone|mobile|@|aadhaar?|\d{4}|pan|full[_-]?name|avatar|razorpay|pgcrypto|encryption/i;

function redactString(str) {
  if (typeof str !== "string" || !POSSIBLE_SENSITIVE.test(str)) return str;
  let sanitized = str;
  for (const pattern of SENSITIVE_PATTERNS) {
    sanitized = sanitized.replace(pattern, (match, p1) => {
      // Patterns without a capture group pass the match offset as p1; bare
      // PII matches (email / 12-digit groups / JWTs) carry no key prefix, so
      // replace the whole match.
      if (typeof p1 !== "string") return "[REDACTED]";
      return match.replace(p1, "[REDACTED]");
    });
  }
  return sanitized;
}

// Object keys whose values are PII/secrets and must be fully redacted.
const SENSITIVE_KEYS = new Set([
  "password",
  "secret",
  "token",
  "authorization",
  "cookie",
  "apikey",
  "api_key",
  "otp",
  "totp",
  "phone",
  "mobile",
  "phone_number",
  "phonenumber",
  "email",
  "user_email",
  "useremail",
  "full_name",
  "fullname",
  "fullName",
  "avatar",
  "avatar_url",
  "avatarurl",
  "avatarUrl",
  "aadhaar",
  "aadhar",
  "pan",
  "pancard",
  "pan_card",
  "pancardnumber",
  "razorpay",
  "razorpaykeyid",
  "razorpaykeysecret",
  "pgcrypto",
  "pgcryptokey",
  "encryption_key",
  "encryptionkey",
  "dbencryptionkey",
]);

function sanitizeLogPayload(item) {
  if (!item) return item;
  if (typeof item === "string") return redactString(item);
  if (typeof item === "number" || typeof item === "boolean") return item;
  if (Array.isArray(item)) return item.map(sanitizeLogPayload);
  if (typeof item === "object") {
    const out = {};
    for (const [k, v] of Object.entries(item)) {
      const lower = k.toLowerCase().replace(/[_-]/g, "");
      if (SENSITIVE_KEYS.has(lower)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeLogPayload(v);
      }
    }
    return out;
  }
  return String(item);
}

class LogBufferEngine extends EventEmitter {
  constructor(maxSize = MAX_BUFFER_SIZE) {
    super();
    this.maxSize = maxSize;
    this.buffer = new Array(maxSize);
    this.head = 0;
    this.count = 0;
    this.sequenceId = 0;
    this.isHooked = false;
    this.activeSSEClients = new Set();
  }

  /**
   * Push a structured log item into the ring buffer
   */
  push(entry) {
    this.sequenceId += 1;
    const logItem = {
      id: this.sequenceId,
      timestamp: entry.timestamp || new Date().toISOString(),
      level: (entry.level || "info").toLowerCase(),
      source: entry.source || "app",
      message: redactString(entry.message || ""),
      details: sanitizeLogPayload(entry.details || null),
      meta: entry.meta ? sanitizeLogPayload(entry.meta) : undefined,
    };

    if (this.maxSize > 0) {
      if (this.count < this.maxSize) {
        this.buffer[(this.head + this.count) % this.maxSize] = logItem;
        this.count += 1;
      } else {
        this.buffer[this.head] = logItem;
        this.head = (this.head + 1) % this.maxSize;
      }
    }

    // Emit event to subscribers
    this.emit("log", logItem);
    return logItem;
  }

  /**
   * Query recent logs with filters
   */
  getLogs({ limit = 200, level, search, sinceId } = {}) {
    const maxItems = Math.min(Math.max(1, Number(limit) || 200), this.maxSize);
    const hasSince = sinceId != null;
    const numSince = hasSince ? Number(sinceId) : null;
    if (hasSince && Number.isNaN(numSince)) return [];

    const targetLevel =
      level && level.toLowerCase() !== "all" ? level.toLowerCase() : null;
    const query = search && search.trim() ? search.trim().toLowerCase() : null;

    const results = [];
    for (let i = this.count - 1; i >= 0; i -= 1) {
      const item = this.buffer[(this.head + i) % this.maxSize];
      if (!item) continue;
      if (hasSince && item.id <= numSince) break;
      if (targetLevel && item.level !== targetLevel) continue;
      if (query) {
        const matched =
          (item.message && item.message.toLowerCase().includes(query)) ||
          (item.source && item.source.toLowerCase().includes(query)) ||
          (item.meta &&
            JSON.stringify(item.meta).toLowerCase().includes(query)) ||
          (item.details &&
            JSON.stringify(item.details).toLowerCase().includes(query));
        if (!matched) continue;
      }
      results.push(item);
      if (results.length >= maxItems) break;
    }

    return results.reverse();
  }

  /**
   * Clear in-memory log buffer
   */
  clear() {
    this.buffer = new Array(this.maxSize);
    this.head = 0;
    this.count = 0;
    this.push({
      level: "info",
      source: "system",
      message: `Console buffer cleared by admin at ${new Date().toLocaleTimeString()}`,
    });
    return true;
  }

  /**
   * Get server resource and log stats
   */
  getStats() {
    const memory = process.memoryUsage();
    return {
      totalBufferedLogs: this.count,
      maxBufferSize: this.maxSize,
      activeSSEClients: this.activeSSEClients.size,
      uptimeSeconds: Math.floor(process.uptime()),
      memory: {
        rssMb: Math.round((memory.rss / 1024 / 1024) * 10) / 10,
        heapUsedMb: Math.round((memory.heapUsed / 1024 / 1024) * 10) / 10,
        heapTotalMb: Math.round((memory.heapTotal / 1024 / 1024) * 10) / 10,
      },
      nodeVersion: process.version,
      platform: process.platform,
      environment: process.env.NODE_ENV || "development",
    };
  }

  /**
   * Hook into stdout/stderr and console.* so all runtime logs are captured
   */
  hookConsole() {
    if (this.isHooked) return;
    this.isHooked = true;

    // keep: console capture shim - routing these through logger would recurse
    const origLog = console.log;
    const origInfo = console.info;
    const origWarn = console.warn;
    const origError = console.error;

    console.log = (...args) => {
      origLog.apply(console, args);
      try {
        const msg = args
          .map((a) =>
            typeof a === "string" ? a : util.inspect(a, { depth: 2 }),
          )
          .join(" ");
        this.push({ level: "info", source: "console", message: msg });
      } catch {
        // intentionally empty - log buffer push failure should not break console
      }
    };

    console.info = (...args) => {
      origInfo.apply(console, args);
      try {
        const msg = args
          .map((a) =>
            typeof a === "string" ? a : util.inspect(a, { depth: 2 }),
          )
          .join(" ");
        this.push({ level: "info", source: "console", message: msg });
      } catch {
        // intentionally empty - log buffer push failure should not break console
      }
    };

    console.warn = (...args) => {
      origWarn.apply(console, args);
      try {
        const msg = args
          .map((a) =>
            typeof a === "string" ? a : util.inspect(a, { depth: 2 }),
          )
          .join(" ");
        this.push({ level: "warn", source: "console", message: msg });
      } catch {
        // intentionally empty - log buffer push failure should not break console
      }
    };

    console.error = (...args) => {
      origError.apply(console, args);
      try {
        const msg = args
          .map((a) =>
            typeof a === "string" ? a : util.inspect(a, { depth: 3 }),
          )
          .join(" ");
        this.push({ level: "error", source: "console", message: msg });
      } catch {
        // intentionally empty - log buffer push failure should not break console
      }
    };

    // Capture unhandled exceptions & rejections to the terminal log buffer
    process.on("unhandledRejection", (reason) => {
      const msg =
        reason instanceof Error
          ? reason.stack || reason.message
          : String(reason);
      this.push({
        level: "error",
        source: "unhandledRejection",
        message: `Unhandled Rejection: ${msg}`,
      });
    });
  }
}

export const logBuffer = new LogBufferEngine();
logBuffer.hookConsole();
export default logBuffer;
