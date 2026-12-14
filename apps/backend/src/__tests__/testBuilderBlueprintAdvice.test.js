import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import express from "express";

const callProvider = jest.fn();
const primary = { apiKey: "fixture-enabled" };
jest.unstable_mockModule("../modules/ai/aiClient.js", () => ({
  AI_CONFIG: primary,
  FALLBACK_CONFIG: {},
  callAIWithFallback: callProvider,
}));
const nextMiddleware = (_req, _res, next) => next();
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 31, role: "admin" };
    next();
  },
  admin: nextMiddleware,
}));
jest.unstable_mockModule("../middleware/origin.middleware.js", () => ({
  restrictAdminOrigin: nextMiddleware,
  validateAdminApiKey: nextMiddleware,
}));
jest.unstable_mockModule("../middleware/rateLimiterFactory.js", () => ({
  adminLimiter: nextMiddleware,
}));
jest.unstable_mockModule("../middleware/csrf.middleware.js", () => ({
  validateCsrfToken: nextMiddleware,
}));
jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    loadAdminPermissions: nextMiddleware,
    requireAdminPermission: nextMiddleware,
  }),
);
jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  auditMiddleware: () => nextMiddleware,
}));
jest.unstable_mockModule("../modules/tests/testBuilder.service.js", () => ({
  default: {},
}));

const { default: router } =
  await import("../modules/tests/testBuilder.routes.js");

describe("Test Builder AI advice", () => {
  let server;
  let url;
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/test-builder", router);
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    url = `http://127.0.0.1:${server.address().port}/api/test-builder/blueprint-advice`;
  });
  afterAll(
    () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  beforeEach(() => {
    primary.apiKey = "fixture-enabled";
    callProvider
      .mockReset()
      .mockResolvedValue({ text: "Review the coverage." });
  });
  const request = (data) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

  it("passes only section numbers and counts to the configured provider", async () => {
    const response = await request({
      format: "sectional",
      sections: [
        {
          requested: 4,
          selected: 2,
          name: "Private content",
          answer: "Private key",
        },
      ],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: { advice: "Review the coverage." },
    });
    const [messages] = callProvider.mock.calls[0];
    expect(JSON.parse(messages[1].content)).toEqual({
      format: "sectional",
      sections: [{ section: 1, requested: 4, selected: 2 }],
    });
  });

  it("rejects invalid counts without a provider call", async () => {
    const response = await request({
      format: "full",
      sections: [{ requested: 1, selected: 2 }],
    });
    expect(response.status).toBe(400);
    expect(callProvider).not.toHaveBeenCalled();
  });

  it("returns a retryable provider-unavailable response without writing anything", async () => {
    primary.apiKey = undefined;
    const response = await request({
      format: "module",
      sections: [{ requested: 15, selected: 15 }],
    });
    expect(response.status).toBe(503);
    expect(callProvider).not.toHaveBeenCalled();
  });
});
