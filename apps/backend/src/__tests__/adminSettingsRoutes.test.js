import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
import express from "express";
import http from "http";

const mockPoolQuery = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
    dbHelpers: {},
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => next(),
  admin: (req, res, next) => next(),
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (req, res, next) => next(),
  invalidateResponseCache: async () => {},
}));

const { default: adminSettingsRouter } =
  await import("../api/routes/admin-settings.js");
const { encryptSettingsSecrets, decryptSettingsSecrets } =
  await import("../services/settingsSecrets.js");

const MASK = "••••••••";
const SECRETS = {
  smtpPassword: "smtp-secret-value",
  razorpayKeySecret: "razorpay-secret-value",
  googleClientSecret: "google-secret-value",
};

let server;
let stored;

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use("/api/admin", adminSettingsRouter);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  return `http://127.0.0.1:${port}/api/admin`;
}

async function stopServer() {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
}

describe("admin settings secret masking (admin-settings.js)", () => {
  const previousKey = process.env.SETTINGS_ENCRYPTION_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SETTINGS_ENCRYPTION_KEY = "t".repeat(32);
    stored = encryptSettingsSecrets({
      siteName: "Trstprep",
      ...SECRETS,
      email: {
        smtpHost: "smtp.example.com",
        smtpPassword: SECRETS.smtpPassword,
      },
    });
    mockPoolQuery.mockImplementation(async (sql, params) => {
      if (typeof sql === "string" && sql.includes("SELECT site_config")) {
        return { rows: [{ site_config: stored }] };
      }
      if (typeof sql === "string" && sql.includes("UPDATE app_settings")) {
        stored = JSON.parse(params[0]);
        return { rows: [{ id: 1 }], rowCount: 1 };
      }
      return { rows: [] };
    });
  });

  afterEach(async () => {
    await stopServer();
    if (previousKey === undefined) delete process.env.SETTINGS_ENCRYPTION_KEY;
    else process.env.SETTINGS_ENCRYPTION_KEY = previousKey;
  });

  it("GET never returns raw secret values to the admin client", async () => {
    const base = await startServer();
    const response = await fetch(`${base}/settings`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.smtpPassword).toBe(MASK);
    expect(body.data.razorpayKeySecret).toBe(MASK);
    expect(body.data.googleClientSecret).toBe(MASK);
    expect(body.data.email.smtpPassword).toBe(MASK);

    const serialized = JSON.stringify(body);
    for (const secret of Object.values(SECRETS)) {
      expect(serialized).not.toContain(secret);
    }
    // Non-secret values survive the masking pass.
    expect(body.data.siteName).toBe("Trstprep");
    expect(body.data.email.smtpHost).toBe("smtp.example.com");
  });

  it("PUT does not persist masked placeholders over stored secrets", async () => {
    const base = await startServer();
    const response = await fetch(`${base}/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        siteName: "Renamed",
        smtpPassword: MASK,
        razorpayKeySecret: MASK,
        googleClientSecret: MASK,
      }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    // Stored JSONB keeps the previous ciphertext for the untouched secrets.
    const clear = decryptSettingsSecrets(stored);
    expect(clear.smtpPassword).toBe(SECRETS.smtpPassword);
    expect(clear.razorpayKeySecret).toBe(SECRETS.razorpayKeySecret);
    expect(clear.googleClientSecret).toBe(SECRETS.googleClientSecret);
    expect(stored.smtpPassword).not.toBe(SECRETS.smtpPassword);
    expect(clear.siteName).toBe("Renamed");

    // The PUT response masks the secrets it returns, too.
    expect(body.data.smtpPassword).toBe(MASK);
    expect(body.data.razorpayKeySecret).toBe(MASK);
    const serialized = JSON.stringify(body);
    for (const secret of Object.values(SECRETS)) {
      expect(serialized).not.toContain(secret);
    }
  });
});
