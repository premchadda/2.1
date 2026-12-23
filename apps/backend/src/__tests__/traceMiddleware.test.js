import { describe, test, expect } from "@jest/globals";
import { EventEmitter } from "events";
import express from "express";
import { monitoringMiddleware } from "../middleware/monitoring.js";
import logBuffer from "../infrastructure/logger/logBuffer.js";
import { traceMiddleware } from "../middleware/trace.middleware.js";

// Regression coverage for issue #83: the HTTP access log must never store a
// verification token in cleartext in the admin-visible log buffer.
const jwt = [
  Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
    "base64url",
  ),
  Buffer.from(JSON.stringify({ id: 1, refreshTokenVersion: 0 })).toString(
    "base64url",
  ),
  "c2lnbmF0dXJlLXZhbHVl",
].join(".");

class MockResponse extends EventEmitter {
  constructor(statusCode = 200) {
    super();
    this.statusCode = statusCode;
    this.headers = {};
  }

  setHeader(name, value) {
    this.headers[name] = value;
  }
}

const makeReq = (url) => ({
  headers: {},
  originalUrl: url,
  url,
  method: "GET",
  ip: "127.0.0.1",
  socket: { remoteAddress: "127.0.0.1" },
  user: { id: 42 },
});

const capture = (url, statusCode = 200) => {
  logBuffer.clear();
  const req = makeReq(url);
  const res = new MockResponse(statusCode);
  traceMiddleware(req, res, () => {});
  res.emit("finish");
  return logBuffer.getLogs().filter((entry) => entry.source === "http");
};

describe("traceMiddleware log-buffer redaction", () => {
  test("masks the verification token in the path but keeps context", () => {
    const logs = capture(`/api/auth/verify-email/${jwt}`);

    expect(logs).toHaveLength(1);
    expect(logs[0].message).not.toContain(jwt);
    expect(logs[0].message).toContain(
      "GET /api/auth/verify-email/[MASKED] 200",
    );
    expect(logs[0].meta.url).not.toContain(jwt);
    expect(logs[0].meta.url).toBe("/api/auth/verify-email/[MASKED]");
    expect(logs[0].meta.method).toBe("GET");
    expect(logs[0].meta.status).toBe(200);
    expect(logs[0].meta.userId).toBe(42);
    expect(typeof logs[0].meta.durationMs).toBe("number");
    expect(logs[0].meta.requestId).toBeTruthy();
  });

  test("masks a token supplied as a query parameter", () => {
    const logs = capture(`/api/auth/verify-email?token=${jwt}`);

    expect(logs).toHaveLength(1);
    expect(logs[0].message).not.toContain(jwt);
    expect(logs[0].meta.url).not.toContain(jwt);
    expect(logs[0].meta.url).toContain("token=");
    // Masked by the URL sanitizer and/or the log buffer's own redaction.
    expect(logs[0].meta.url).toMatch(/token=(%5BMASKED%5D|\[REDACTED\])/);
  });

  test("keeps ordinary URLs intact", () => {
    const logs = capture("/api/tests/123/questions?page=2");

    expect(logs).toHaveLength(1);
    expect(logs[0].message).toContain(
      "GET /api/tests/123/questions?page=2 200",
    );
    expect(logs[0].meta.url).toBe("/api/tests/123/questions?page=2");
  });

  test("does not log the admin log-stream request (self-loop guard)", () => {
    const logs = capture("/api/admin/logs/stream");
    expect(logs).toHaveLength(0);
  });
});

describe("trace and monitoring placement", () => {
  test("correlates both malformed body rejection and authenticated route rejection", async () => {
    const app = express();
    app.use(traceMiddleware);
    app.use(express.json({ limit: "1kb" }));
    app.use(monitoringMiddleware);
    app.put("/api/tests/1/submit", (_req, res) =>
      res.status(403).json({ success: false }),
    );
    app.use((error, _req, res, _next) => res.status(error.status || 500).end());
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise((resolve, reject) => {
        if (server.listening) resolve();
        else server.once("listening", resolve).once("error", reject);
      });
      const url = `http://127.0.0.1:${server.address().port}/api/tests/1/submit`;
      const malformed = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: "{",
      });
      expect(malformed.status).toBe(400);
      expect(malformed.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
      const rejected = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ valid: true }),
      });
      expect(rejected.status).toBe(403);
      expect(rejected.headers.get("x-trace-id")).toBe(
        rejected.headers.get("x-request-id"),
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
