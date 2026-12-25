import express from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  it,
  jest,
} from "@jest/globals";

const payment = {
  id: 8,
  status: "success",
  amount: "300.00",
  gateway: "razorpay",
  gateway_payment_id: "pay_fixture",
  metadata: {},
};
const client = { query: jest.fn() };
const withTransaction = jest.fn((action) => action(client));
const pool = {
  query: jest.fn(async (sql) => ({
    rows: sql.includes("SELECT id, status") ? [payment] : [],
  })),
};
const gateway = { refund: jest.fn(), fetchMultipleRefund: jest.fn() };
const getFullSettings = jest.fn();

jest.unstable_mockModule("razorpay", () => ({
  default: class {
    payments = gateway;
  },
}));
jest.unstable_mockModule("../services/SettingsService.js", () => ({
  getFullSettings,
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool,
    dbHelpers: {
      withTransaction,
      findOne: jest.fn(async () => null),
      updateById: jest.fn(async () => ({})),
      insertOne: jest.fn(),
    },
  }),
);
const invalidateUserCache = jest.fn(async () => {});
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 1 };
    next();
  },
  admin: (_req, _res, next) => next(),
  invalidateUserCache,
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(async () => {}),
}));
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { warn: jest.fn(), error: jest.fn() },
}));

const { default: router } = await import("../api/routes/admin-payments.js");
let server;
let url;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(router);
  server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  url = `http://127.0.0.1:${server.address().port}/8/refund`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  withTransaction.mockClear();
  client.query.mockReset().mockImplementation(async (sql) => ({
    rows: sql.startsWith("UPDATE payments")
      ? [{ ...payment, status: "refunded" }]
      : [payment],
  }));
  getFullSettings.mockResolvedValue({
    payment: { razorpayKeyId: "fixture", razorpayKeySecret: "fixture" },
  });
  gateway.fetchMultipleRefund.mockReset().mockResolvedValue({ items: [] });
  gateway.refund.mockReset();
});

it.each([
  [{ statusCode: 503, message: "Already processing" }, 502],
  [{ id: "rfnd_fixture", status: "pending", amount: 30000 }, 202],
  [{ id: "rfnd_fixture", status: "failed", amount: 30000 }, 502],
])(
  "leaves ledgers untouched when the gateway has not confirmed settlement",
  async (reply, status) => {
    if (reply.statusCode) gateway.refund.mockRejectedValue(reply);
    else gateway.refund.mockResolvedValue(reply);
    const response = await fetch(url, { method: "POST" });
    expect(response.status).toBe(status);
    expect((await response.json()).success).toBe(false);
    expect(withTransaction).not.toHaveBeenCalled();
  },
);

it("uses confirmed gateway amount and records the refund in its ledger transaction", async () => {
  gateway.refund.mockResolvedValue({
    id: "rfnd_fixture",
    status: "processed",
    amount: 30000,
  });
  const response = await fetch(url, { method: "POST" });
  expect(response.status).toBe(200);
  expect((await response.json()).success).toBe(true);
  expect(withTransaction).toHaveBeenCalledTimes(1);
  expect(gateway.refund).toHaveBeenCalledWith(
    "pay_fixture",
    expect.objectContaining({
      amount: 30000,
      receipt: expect.stringMatching(/^admin-/),
    }),
  );
});
