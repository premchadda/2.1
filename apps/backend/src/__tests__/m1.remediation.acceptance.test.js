import { jest, describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, "../..");
const REPO_ROOT = path.resolve(BACKEND_ROOT, "../..");
const SRC_ROOT = path.resolve(__dirname, "..");

// Synthetic local-only fixtures (assembled at runtime so static secret scanners
// do not confuse unit-test placeholders with real credentials).
const TEST_ENV_BASE = {
  ...process.env,
  DATABASE_URL: [
    "postgresql://",
    "test_user",
    ":",
    "test_pass",
    "@localhost:5432/trstprep_test",
  ].join(""),
  JWT_SECRET: ["Abc123!@#", "TestJwtSecretKey", "32CharsLong!!"].join(""),
  JWT_REFRESH_SECRET: ["Xyz789$%^", "TestRefreshSecret", "32CharsLong!"].join(
    "",
  ),
  DB_ENCRYPTION_KEY: ["0123456789abcdef", "0123456789abcdef"].join(""),
  TRUST_PROXY_CIDRS: "",
  COOKIE_SAMESITE: "",
  COOKIE_DOMAIN: "",
  COOKIE_SECURE: "",
  FILE_CACHE_ENABLED: "false",
};

jest.setTimeout(90000);

function evalBackendModule(code, envOverrides = {}) {
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: BACKEND_ROOT,
    env: { ...TEST_ENV_BASE, ...envOverrides },
    encoding: "utf8",
    timeout: 60000,
  });
  return res;
}

function collectJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && /\.(js|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe("M1 Acceptance: trust proxy CIDR, sameSite: lax, and responseCache invalidation", () => {
  describe("trust proxy CIDR defaults & overrides in app-port5001.js", () => {
    it.each([
      {
        label:
          "production with unset TRUST_PROXY_CIDRS defaults to private subnets",
        env: { NODE_ENV: "production", TRUST_PROXY_CIDRS: "" },
        assert: (val) => {
          expect(Array.isArray(val)).toBe(true);
          expect(val).toEqual(
            expect.arrayContaining(["loopback", "linklocal", "uniquelocal"]),
          );
          expect(val).not.toBe(true);
        },
      },
      {
        label: "development with unset TRUST_PROXY_CIDRS remains false",
        env: { NODE_ENV: "development", TRUST_PROXY_CIDRS: "" },
        assert: (val) => {
          expect(val).toBe(false);
        },
      },
      {
        label: "test with unset TRUST_PROXY_CIDRS remains false",
        env: { NODE_ENV: "test", TRUST_PROXY_CIDRS: "" },
        assert: (val) => {
          expect(val).toBe(false);
        },
      },
      {
        label:
          "explicit TRUST_PROXY_CIDRS=false disables trust proxy in production",
        env: { NODE_ENV: "production", TRUST_PROXY_CIDRS: "false" },
        assert: (val) => {
          expect(val).toBe(false);
        },
      },
      {
        label:
          "explicit TRUST_PROXY_CIDRS=none disables trust proxy in production",
        env: { NODE_ENV: "production", TRUST_PROXY_CIDRS: "none" },
        assert: (val) => {
          expect(val).toBe(false);
        },
      },
      {
        label: "explicit CIDR list is parsed into array",
        env: {
          NODE_ENV: "production",
          TRUST_PROXY_CIDRS: "127.0.0.1, 10.0.0.0/8",
        },
        assert: (val) => {
          expect(val).toEqual(["127.0.0.1", "10.0.0.0/8"]);
        },
      },
    ])("$label", ({ env, assert }) => {
      const code = `
        import app from "./src/app-port5001.js";
        process.stdout.write("__TRUST_PROXY__=" + JSON.stringify(app.get("trust proxy")) + "\\n");
        process.exit(0);
      `;
      const res = evalBackendModule(code, env);
      expect(res.status).toBe(0);
      const line = res.stdout
        .split(/\r?\n/)
        .find((l) => l.startsWith("__TRUST_PROXY__="));
      expect(line).toBeDefined();
      const parsed = JSON.parse(line.slice("__TRUST_PROXY__=".length));
      assert(parsed);
    });

    it("passes TRUST_PROXY_CIDRS to backend services in docker-compose.yml", () => {
      const composePath = path.join(REPO_ROOT, "docker-compose.yml");
      const content = fs.readFileSync(composePath, "utf8");
      const matches = content.match(/TRUST_PROXY_CIDRS/g) || [];
      expect(matches.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("sameSite: lax cookie policy & COOKIE_DOMAIN overrides", () => {
    it.each([
      {
        label: "production defaults to sameSite=lax, secure=true, no domain",
        env: {
          NODE_ENV: "production",
          COOKIE_SAMESITE: "",
          COOKIE_DOMAIN: "",
          COOKIE_SECURE: "",
        },
        expected: { sameSite: "lax", secure: true, hasDomain: false },
      },
      {
        label: "staging defaults to sameSite=lax, secure=true",
        env: {
          NODE_ENV: "staging",
          COOKIE_SAMESITE: "",
          COOKIE_DOMAIN: "",
          COOKIE_SECURE: "",
        },
        expected: { sameSite: "lax", secure: true, hasDomain: false },
      },
      {
        label:
          "explicit COOKIE_SAMESITE=none + COOKIE_DOMAIN overrides defaults",
        env: {
          NODE_ENV: "production",
          COOKIE_SAMESITE: "none",
          COOKIE_DOMAIN: ".trstprep.com",
          COOKIE_SECURE: "false",
        },
        // sameSite=none requires secure=true even if COOKIE_SECURE=false
        expected: {
          sameSite: "none",
          secure: true,
          hasDomain: true,
          domain: ".trstprep.com",
        },
      },
      {
        label: "development defaults to sameSite=lax, secure=false",
        env: {
          NODE_ENV: "development",
          COOKIE_SAMESITE: "",
          COOKIE_DOMAIN: "",
          COOKIE_SECURE: "",
        },
        expected: { sameSite: "lax", secure: false, hasDomain: false },
      },
    ])("auth.service.js CookieOptions: $label", ({ env, expected }) => {
      const code = `
        import { CookieOptions, RefreshCookieOptions } from "./src/modules/auth/auth.service.js";
        process.stdout.write("__COOKIES__=" + JSON.stringify({ CookieOptions, RefreshCookieOptions }) + "\\n");
        process.exit(0);
      `;
      const res = evalBackendModule(code, env);
      expect(res.status).toBe(0);
      const line = res.stdout
        .split(/\r?\n/)
        .find((l) => l.startsWith("__COOKIES__="));
      expect(line).toBeDefined();
      const { CookieOptions, RefreshCookieOptions } = JSON.parse(
        line.slice("__COOKIES__=".length),
      );
      for (const opts of [CookieOptions, RefreshCookieOptions]) {
        expect(opts.sameSite).toBe(expected.sameSite);
        expect(opts.secure).toBe(expected.secure);
        expect(opts.httpOnly).toBe(true);
        if (expected.hasDomain) {
          expect(opts.domain).toBe(expected.domain);
        } else {
          expect(opts.domain).toBeUndefined();
        }
      }
    });

    describe("csrf.middleware.js setCsrfCookie alignment", () => {
      let setCsrfCookie;
      let csrfCleanupInterval;
      const savedEnv = {
        NODE_ENV: process.env.NODE_ENV,
        COOKIE_DOMAIN: process.env.COOKIE_DOMAIN,
        COOKIE_SECURE: process.env.COOKIE_SECURE,
      };

      beforeAll(async () => {
        const mod = await import("../middleware/csrf.middleware.js");
        setCsrfCookie = mod.setCsrfCookie;
        csrfCleanupInterval = mod.csrfCleanupInterval;
      });

      afterAll(() => {
        if (csrfCleanupInterval) clearInterval(csrfCleanupInterval);
        for (const [k, v] of Object.entries(savedEnv)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      });

      it("sets sameSite=lax, secure=true in production/staging and propagates COOKIE_DOMAIN", () => {
        const mockRes = { cookie: jest.fn() };

        process.env.NODE_ENV = "production";
        delete process.env.COOKIE_DOMAIN;
        delete process.env.COOKIE_SECURE;
        setCsrfCookie(mockRes, "tok-1");
        expect(mockRes.cookie).toHaveBeenLastCalledWith(
          "_csrf_token",
          "tok-1",
          expect.objectContaining({
            sameSite: "lax",
            secure: true,
            httpOnly: false,
          }),
        );
        expect(mockRes.cookie.mock.calls[0][2].domain).toBeUndefined();

        process.env.NODE_ENV = "staging";
        process.env.COOKIE_DOMAIN = ".trstprep.com";
        setCsrfCookie(mockRes, "tok-2");
        expect(mockRes.cookie).toHaveBeenLastCalledWith(
          "_csrf_token",
          "tok-2",
          expect.objectContaining({
            sameSite: "lax",
            secure: true,
            domain: ".trstprep.com",
          }),
        );
      });
    });

    it("documents COOKIE_SAMESITE=lax and TRUST_PROXY_CIDRS in .env.example", () => {
      const envExample = fs.readFileSync(
        path.join(BACKEND_ROOT, ".env.example"),
        "utf8",
      );
      expect(envExample).toMatch(/COOKIE_SAMESITE\s*=\s*lax/);
      expect(envExample).toMatch(/TRUST_PROXY_CIDRS/);
    });
  });

  describe("responseCache & invalidateResponseCache coverage", () => {
    it("evicts cached entries on invalidateResponseCache including trailing-colon prefix namespaces", async () => {
      const prevFileCache = process.env.FILE_CACHE_ENABLED;
      process.env.FILE_CACHE_ENABLED = "false";
      try {
        const { responseCache, invalidateResponseCache } =
          await import("../middleware/responseCache.middleware.js");

        const runRequest = async (mw, url) => {
          const headers = {};
          let body = null;
          const req = {
            method: "GET",
            originalUrl: url,
            url,
            path: url.split("?")[0],
          };
          const res = {
            statusCode: 200,
            set: (k, v) => {
              headers[k] = v;
            },
            json: (payload) => {
              body = payload;
              return res;
            },
            send: (payload) => {
              body = payload;
              return res;
            },
            on: () => {},
          };
          let calledNext = false;
          await mw(req, res, () => {
            calledNext = true;
            res.json({ success: true, url });
          });
          return { headers, body, calledNext };
        };

        for (const ns of [
          "res:public:exams:year:",
          "res:public:test-series:",
          "public-faqs",
          "smart-revision-due",
        ]) {
          const mw = responseCache(ns, 60, { userScoped: false });
          const url = `/api/test-cache/${encodeURIComponent(ns)}?v=1`;
          const first = await runRequest(mw, url);
          expect(first.calledNext).toBe(true);
          expect(first.headers["X-Cache"]).toBe("MISS");

          const second = await runRequest(mw, url);
          expect(second.calledNext).toBe(false);
          expect(second.headers["X-Cache"]).toBe("HIT");

          await invalidateResponseCache(ns);

          const third = await runRequest(mw, url);
          expect(third.calledNext).toBe(true);
          expect(third.headers["X-Cache"]).toBe("MISS");
        }
      } finally {
        if (prevFileCache === undefined) delete process.env.FILE_CACHE_ENABLED;
        else process.env.FILE_CACHE_ENABLED = prevFileCache;
      }
    });

    it("wires invalidateResponseCache for all 32 formerly uninvalidated tags plus parity tags", () => {
      const files = collectJsFiles(SRC_ROOT);
      const fileContents = new Map(
        files.map((f) => [
          path.relative(SRC_ROOT, f).replace(/\\/g, "/"),
          fs.readFileSync(f, "utf8"),
        ]),
      );

      const allBackendText = [...fileContents.values()].join("\n");

      const requiredTags = [
        "subscription-plans",
        "public-faqs",
        "public-stats-v2",
        "public-search-v2",
        "exams-list",
        "exams-by-slug",
        "exams-compare",
        "exams-year",
        "res:public:exams:year:",
        "res:public:exams:years:",
        "res:public:exams:updates:",
        "res:public:test-series:",
        "bookmarks-list",
        "doubts",
        "smart-revision-due",
        "test-result",
        "test-result-attempt",
        "user-attempts",
        "user-incomplete-attempts",
        "intelligence-top-performers",
        "intelligence-weak-topics",
        "intelligence-recommendations",
        "intelligence-leaderboard",
        "intelligence-streak",
        "admin-analytics-funnel",
        "admin-analytics-cohort",
        "admin-analytics-engagement",
        "admin-payment-stats",
        "admin-audit-logs",
        "admin-audit-stats",
        "admin-backups",
        "admin-recent-activity",
      ];

      const missingInvalidations = [];
      for (const tag of requiredTags) {
        const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(
          `invalidateResponseCache\\s*\\(\\s*["'\`]${escaped}["'\`]`,
        );
        if (!re.test(allBackendText)) {
          missingInvalidations.push(tag);
        }
      }
      expect(missingInvalidations).toEqual([]);

      // Key mutation-owner parity assertions
      expect(fileContents.get("api/routes/bookmarks.js")).toMatch(
        /invalidateResponseCache\s*\(\s*["'`]bookmarks-list["'`]/,
      );
      expect(fileContents.get("api/routes/doubts.js")).toMatch(
        /invalidateResponseCache\s*\(\s*["'`]doubts["'`]/,
      );
      expect(fileContents.get("modules/exams/examYearly.routes.js")).toMatch(
        /invalidateResponseCache\s*\(\s*["'`]res:public:exams:updates:["'`]/,
      );
      expect(fileContents.get("middleware/audit.middleware.js")).toMatch(
        /invalidateResponseCache\s*\(\s*["'`]admin-audit-logs["'`]/,
      );
      expect(fileContents.get("middleware/audit.middleware.js")).toMatch(
        /invalidateResponseCache\s*\(\s*["'`]admin-audit-stats["'`]/,
      );
      expect(fileContents.get("api/routes/admin-catalog.js")).toMatch(
        /invalidateStudyCaches\s*\(/,
      );
      for (const pypOwner of [
        "api/routes/admin-bulk-ops.js",
        "api/routes/admin-import.js",
        "api/routes/admin-test-series.js",
        "api/routes/admin-exams.js",
      ]) {
        expect(fileContents.get(pypOwner)).toMatch(
          /PUBLIC_PYP_CACHE_NAMESPACE/,
        );
      }
    });
  });
});
