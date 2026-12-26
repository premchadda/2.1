// Render service previews inherit base-service environment variables. Do not
// allow a preview startup to use inherited database/cache/transport settings.
// This module must evaluate before any database, cache or provider module.
const DB_KEYS = [
  "DATABASE_URL",
  "DATABASE_APP_URL",
  "DATABASE_APP_READ_URL",
  "DATABASE_READ_URL",
  "PG_MIGRATION_DATABASE_URL",
];
const REDIS_KEYS = [
  "REDIS_URL",
  "REDIS_HOST",
  "REDIS_PORT",
  "REDIS_PASSWORD",
  "REDIS_DB",
  "REDIS_TLS",
  "REDIS_TLS_REJECT_UNAUTHORIZED",
];
const disabledKeys = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SERVICE_KEY",
  "SUPABASE_STORAGE_BUCKET",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_REGION",
  "S3_BUCKET",
  "S3_ENDPOINT",
  "S3_PUBLIC_URL",
  "SMTP_HOST",
  "SMTP_USER",
  "SMTP_PASS",
  "SMTP_PASSWORD",
  "SENDGRID_API_KEY",
  "TWILIO_AUTH_TOKEN",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "AI_API_KEY",
  "AI_FALLBACK_API_KEY",
  "AI_BASE_URL",
  "AI_FALLBACK_BASE_URL",
  "SENTRY_DSN",
  "ADMIN_API_KEY",
  "PGCRYPTO_KEY",
  "SETTINGS_ENCRYPTION_KEY",
  "JWT_2FA_SECRET",
  "JWT_RESET_SECRET",
  "CSRF_SECRET",
  "COOKIE_SECRET",
  "COOKIE_DOMAIN",
  "METRICS_AUTH_TOKEN",
];
const reject = (message) => {
  throw new Error(`Preview isolation refused: ${message}`);
};
const parse = (raw, protocols, label) => {
  let url;
  try {
    url = new URL(raw);
  } catch {
    reject(`${label} must be a valid URL`);
  }
  if (!protocols.includes(url.protocol) || !url.hostname || url.hash)
    reject(`${label} is invalid`);
  return url;
};
const canonicalHost = (host) => host.toLowerCase().replace(/\.$/, "");
// Direct Supabase host and pooler usernames identify the same project even
// across ports/regions/roles. Do not guess a project for ambiguous pooler URLs.
export function databaseIdentity(raw, label = "database") {
  const url = parse(raw, ["postgres:", "postgresql:"], label);
  // Prevent query-string host/user overrides defeating identity comparison.
  if (
    [...url.searchParams.keys()].some(
      (key) => !["sslmode", "application_name"].includes(key),
    )
  )
    reject(`${label} has unsupported connection options`);
  const host = canonicalHost(url.hostname);
  const direct = host.match(/^db\.([a-z0-9]+)\.supabase\.(?:co|com)$/);
  if (direct) return `supabase:${direct[1]}`;
  if (host.endsWith(".pooler.supabase.com")) {
    let username;
    try {
      username = decodeURIComponent(url.username);
    } catch {
      reject(`${label} has invalid username`);
    }
    const ref = username.match(/^[a-zA-Z0-9_-]+\.([a-z0-9]+)$/);
    if (!ref) reject(`${label} does not identify a Supabase project`);
    return `supabase:${ref[1]}`;
  }
  if (/supabase\.(co|com)$/.test(host))
    reject(`${label} uses an ambiguous Supabase endpoint`);
  return `host:${host}`;
}
const redisIdentity = (raw, label) => {
  const url = parse(raw, ["redis:", "rediss:"], label);
  if (url.search) reject(`${label} has unsupported connection options`);
  return canonicalHost(url.hostname);
};
export function isolatePreviewEnvironment(env) {
  if (env.IS_PULL_REQUEST !== "true") return false;
  const owner = env.TRSTPREP_PREVIEW_DATABASE_URL;
  if (!owner) reject("dedicated TRSTPREP_PREVIEW_DATABASE_URL required");
  const identity = databaseIdentity(owner, "preview database");
  if (identity !== env.TRSTPREP_PREVIEW_DATABASE_IDENTITY)
    reject(
      "preview database identity does not match explicit staging identity",
    );
  for (const key of DB_KEYS) {
    if (env[key] && databaseIdentity(env[key], key) === identity)
      reject("preview database overlaps an inherited database");
  }
  const app = env.TRSTPREP_PREVIEW_DATABASE_APP_URL || "";
  if (app && databaseIdentity(app, "preview application database") !== identity)
    reject("preview application database must use the same isolated target");
  if (env.REQUIRE_RLS_APP_ROLE === "true" && !app)
    reject("dedicated preview application role is required");
  const redis = env.TRSTPREP_PREVIEW_REDIS_URL || "";
  if (redis) {
    const host = redisIdentity(redis, "preview Redis");
    if (host !== env.TRSTPREP_PREVIEW_REDIS_HOST)
      reject("preview Redis host does not match staging identity");
    if (
      (env.REDIS_URL &&
        redisIdentity(env.REDIS_URL, "inherited Redis") === host) ||
      (env.REDIS_HOST && canonicalHost(env.REDIS_HOST) === host)
    )
      reject("preview Redis overlaps inherited Redis");
  }
  const secrets = ["JWT_SECRET", "JWT_REFRESH_SECRET", "DB_ENCRYPTION_KEY"];
  const inheritedSecrets = new Set(
    [
      ...secrets,
      "JWT_2FA_SECRET",
      "JWT_RESET_SECRET",
      "PGCRYPTO_KEY",
      "CSRF_SECRET",
      "COOKIE_SECRET",
    ]
      .map((key) => env[key])
      .filter(Boolean),
  );
  for (const key of secrets) {
    const value = env[`TRSTPREP_PREVIEW_${key}`];
    if (!value || inheritedSecrets.has(value))
      reject(`dedicated TRSTPREP_PREVIEW_${key} required`);
  }
  if (
    env.TRSTPREP_PREVIEW_JWT_SECRET === env.TRSTPREP_PREVIEW_JWT_REFRESH_SECRET
  )
    reject("preview JWT secrets must differ");
  // Apply only after all checks pass. Empty strings block later dotenv loads
  // from restoring inherited settings. Preview outbound transport stays off.
  for (const key of [...DB_KEYS, ...REDIS_KEYS, ...disabledKeys]) env[key] = "";
  env.DATABASE_URL = owner;
  env.DATABASE_APP_URL = app;
  env.REDIS_URL = redis;
  for (const key of secrets) env[key] = env[`TRSTPREP_PREVIEW_${key}`];
  env.EMAIL_PROVIDER = "none";
  env.SMS_PROVIDER = "none";
  env.STORAGE_PROVIDER = "local";
  env.TEST_CONTENT_PROVIDER = "local";
  return true;
}
// ESM caching ensures a process runs the guard once, before dependent reads.
isolatePreviewEnvironment(process.env);
