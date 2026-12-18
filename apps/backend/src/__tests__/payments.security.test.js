import crypto from "crypto";
import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";

const mockPoolQuery = jest.fn();
const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();
const mockPoolConnect = jest.fn(async () => ({
  query: mockClientQuery,
  release: mockClientRelease,
}));
const mockFind = jest.fn();
const mockFindOne = jest.fn();
const mockFindById = jest.fn();
const mockInsertOne = jest.fn();
const mockUpdateById = jest.fn();
const mockWithTransaction = jest.fn(async (cb) =>
  cb({ query: mockClientQuery }),
);
const mockEmailSend = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: (...args) => mockPoolQuery(...args),
      connect: (...args) => mockPoolConnect(...args),
    },
    dbHelpers: {
      find: (...args) => mockFind(...args),
      findOne: (...args) => mockFindOne(...args),
      findById: (...args) => mockFindById(...args),
      insertOne: (...args) => mockInsertOne(...args),
      updateById: (...args) => mockUpdateById(...args),
      withTransaction: (...args) => mockWithTransaction(...args),
    },
  }),
);

jest.unstable_mockModule("../services/EmailService.js", () => ({
  default: {
    getHtmlWrapper: (title, body) => `<html><h1>${title}</h1>${body}</html>`,
    send: (...args) => mockEmailSend(...args),
  },
}));

jest.unstable_mockModule("../services/SettingsService.js", () => ({
  isFeatureEnabled: jest.fn(async () => true),
  getFullSettings: jest.fn(async () => ({
    payment: {
      razorpayKeyId: "rzp_test_key",
      razorpayKeySecret: "rzp_test_secret",
      currency: "INR",
    },
  })),
}));

jest.unstable_mockModule("razorpay", () => ({
  default: class MockRazorpay {
    constructor() {
      this.orders = {
        create: jest.fn(),
        fetch: jest.fn(),
      };
    }
  },
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  optionalAuth: (_req, _res, next) => next(),
  protect: (_req, _res, next) => next(),
  admin: (_req, _res, next) => next(),
}));

const { default: paymentsRouter } = await import("../api/routes/payments.js");

const getHandler = (path) => {
  const layer = paymentsRouter.stack.find(
    (l) => l.route && l.route.path === path && l.route.methods.post,
  );
  return layer.route.stack.slice(-1)[0].handle;
};

const invoke = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        resolve({ status: this.statusCode, body: data });
        return this;
      },
    };
    Promise.resolve(
      handler(req, res, (err) => {
        if (err) reject(err);
        else resolve({ status: res.statusCode, body: null });
      }),
    ).catch(reject);
  });

const signWebhook = (rawBody, secret) =>
  crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

const signMockVerify = (orderId, paymentId, secret) =>
  crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

describe("payments.js security & integrity fixes", () => {
  const prevWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const prevKeySecret = process.env.RAZORPAY_KEY_SECRET;
  const prevKeyId = process.env.RAZORPAY_KEY_ID;
  const prevMock = process.env.ALLOW_MOCK_PAYMENTS;
  const prevNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_test_123";
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
    process.env.RAZORPAY_KEY_ID = "rzp_test_key";
    process.env.ALLOW_MOCK_PAYMENTS = "true";
    process.env.NODE_ENV = "test";
    mockPoolQuery.mockResolvedValue({ rows: [] });
    mockClientQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    mockFind.mockResolvedValue([]);
    mockFindById.mockResolvedValue({
      id: 42,
      name: '<script>alert("xss")</script>',
      email: "user@example.com",
      proExpiry: null,
    });
    mockInsertOne.mockResolvedValue({ id: 100 });
    mockUpdateById.mockResolvedValue({ id: 42 });
    mockEmailSend.mockResolvedValue(true);
  });

  afterEach(() => {
    if (prevWebhookSecret === undefined)
      delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevWebhookSecret;
    if (prevKeySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevKeySecret;
    if (prevKeyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevKeyId;
    if (prevMock === undefined) delete process.env.ALLOW_MOCK_PAYMENTS;
    else process.env.ALLOW_MOCK_PAYMENTS = prevMock;
    process.env.NODE_ENV = prevNodeEnv;
  });

  it("acquires the exact same canonical advisory lock keys in verify and payment.captured webhook", async () => {
    const orderId = "order_mock_shared_1";
    const paymentId = "pay_shared_1";

    // Run /verify
    const verifyLocks = [];
    mockClientQuery.mockImplementation(async (sql, params) => {
      if (String(sql).includes("pg_advisory_xact_lock")) {
        verifyLocks.push({ sql, params });
      }
      return { rows: [], rowCount: 1 };
    });

    const verifyRes = await invoke(getHandler("/verify"), {
      user: { id: 42 },
      body: {
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signMockVerify(
          orderId,
          paymentId,
          "rzp_test_secret",
        ),
        planId: "pro-monthly",
      },
    });
    expect(verifyRes.status).toBe(200);

    // Run /webhook payment.captured
    const webhookLocks = [];
    mockClientQuery.mockImplementation(async (sql, params) => {
      if (String(sql).includes("pg_advisory_xact_lock")) {
        webhookLocks.push({ sql, params });
      }
      return { rows: [], rowCount: 1 };
    });

    const payload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: orderId,
            amount: 9900,
            currency: "INR",
            notes: { userId: 42, planId: "pro-monthly" },
          },
        },
      },
    };
    const rawBody = JSON.stringify(payload);
    const webhookRes = await invoke(getHandler("/webhook"), {
      body: payload,
      rawBody,
      headers: {
        "x-razorpay-signature": signWebhook(rawBody, "whsec_test_123"),
      },
    });
    expect(webhookRes.status).toBe(200);

    expect(verifyLocks).toEqual([
      {
        sql: "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        params: [`razorpay:order:${orderId}`],
      },
      {
        sql: "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        params: [`razorpay:payment:${paymentId}`],
      },
    ]);
    expect(webhookLocks).toEqual(verifyLocks);
  });

  it("isolates recordAdminPayment with a SAVEPOINT and rolls back cleanly if transactions insert fails", async () => {
    const orderId = "order_mock_sp_1";
    const paymentId = "pay_sp_1";

    // Case 1: recordAdminPayment fails -> savepoint rolled back, COMMIT still runs
    mockClientQuery.mockImplementation(async (sql) => {
      if (String(sql).includes("INSERT INTO payments")) {
        const err = new Error("mirror down");
        err.code = "23502";
        throw err;
      }
      return { rows: [], rowCount: 1 };
    });

    const resOk = await invoke(getHandler("/verify"), {
      user: { id: 42 },
      body: {
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signMockVerify(
          orderId,
          paymentId,
          "rzp_test_secret",
        ),
        planId: "pro-monthly",
      },
    });
    expect(resOk.status).toBe(200);
    const sqls1 = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls1).toContain("SAVEPOINT sp_admin_payment");
    expect(sqls1).toContain("ROLLBACK TO SAVEPOINT sp_admin_payment");
    expect(sqls1).toContain("COMMIT");

    // Case 2: transactions insert fails -> transaction rolls back and returns 500
    jest.clearAllMocks();
    mockFindById.mockResolvedValue({
      id: 42,
      name: "Alice",
      email: "alice@example.com",
      proExpiry: null,
    });
    mockClientQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    mockInsertOne.mockRejectedValueOnce(new Error("unique violation"));

    const resFail = await invoke(getHandler("/verify"), {
      user: { id: 42 },
      body: {
        razorpay_order_id: "order_mock_sp_2",
        razorpay_payment_id: "pay_sp_2",
        razorpay_signature: signMockVerify(
          "order_mock_sp_2",
          "pay_sp_2",
          "rzp_test_secret",
        ),
        planId: "pro-monthly",
      },
    });
    expect(resFail.status).toBe(500);
    const sqls2 = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls2).toContain("ROLLBACK TO SAVEPOINT sp_verify_txn");
    expect(sqls2).toContain("ROLLBACK");
    expect(sqls2).not.toContain("COMMIT");
  });

  it("records captured payment as needs_review instead of dropping it when coupon consumption fails", async () => {
    mockClientQuery.mockImplementation(async (sql) => {
      if (String(sql).includes("UPDATE coupons")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 1 };
    });

    const payload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_coupon_race",
            order_id: "order_coupon_race",
            amount: 49900,
            currency: "INR",
            notes: {
              userId: 42,
              planId: "pro-monthly",
              couponCode: "SAVE50",
            },
          },
        },
      },
    };
    const rawBody = JSON.stringify(payload);
    const res = await invoke(getHandler("/webhook"), {
      body: payload,
      rawBody,
      headers: {
        "x-razorpay-signature": signWebhook(rawBody, "whsec_test_123"),
      },
    });

    expect(res.status).toBe(200);
    expect(mockUpdateById).not.toHaveBeenCalled(); // no discounted Pro grant
    expect(mockInsertOne).toHaveBeenCalledWith(
      "transactions",
      expect.objectContaining({
        orderId: "order_coupon_race",
        paymentId: "pay_coupon_race",
        status: "needs_review",
      }),
      expect.anything(),
    );
    const paymentInsert = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO payments"),
    );
    expect(paymentInsert).toBeDefined();
    expect(paymentInsert[1][6]).toBe("needs_review");
    expect(JSON.parse(paymentInsert[1][4])).toMatchObject({
      couponCode: "SAVE50",
      couponExhausted: true,
      requiresManualReview: true,
    });
    const eventUpdate = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE webhook_events SET status=$3"),
    );
    expect(eventUpdate[1][2]).toBe("needs_review");
  });

  it("escapes HTML in webhook receipt email and returns 200 without awaiting SMTP", async () => {
    let resolveEmail;
    mockEmailSend.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveEmail = resolve;
        }),
    );

    const payload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_xss_1",
            order_id: "order_xss_1",
            amount: 9900,
            currency: "INR",
            notes: { userId: 42, planId: "pro-monthly" },
          },
        },
      },
    };
    const rawBody = JSON.stringify(payload);
    const res = await invoke(getHandler("/webhook"), {
      body: payload,
      rawBody,
      headers: {
        "x-razorpay-signature": signWebhook(rawBody, "whsec_test_123"),
      },
    });

    // Response returned before email promise resolved
    expect(res.status).toBe(200);
    await new Promise((r) => setImmediate(r));
    expect(mockEmailSend).toHaveBeenCalledTimes(1);
    const html = mockEmailSend.mock.calls[0][2];
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).toContain(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;",
    );
    resolveEmail(true);
  });

  it("reuses txRow.id in refund.processed without calling dbHelpers.findOne on another connection", async () => {
    mockClientQuery.mockImplementation(async (sql) => {
      if (String(sql).includes("FROM transactions WHERE payment_id")) {
        return {
          rows: [{ id: 777, user_id: 42, amount: 99, status: "completed" }],
        };
      }
      if (String(sql).includes("FROM payments WHERE gateway_payment_id")) {
        return {
          rows: [{ amount: 99, status: "success", metadata: {} }],
        };
      }
      return { rows: [], rowCount: 1 };
    });

    const payload = {
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_1",
            payment_id: "pay_ref_1",
            amount: 9900,
            status: "processed",
          },
        },
      },
    };
    const rawBody = JSON.stringify(payload);
    const res = await invoke(getHandler("/webhook"), {
      body: payload,
      rawBody,
      headers: {
        "x-razorpay-signature": signWebhook(rawBody, "whsec_test_123"),
      },
    });

    expect(res.status).toBe(200);
    expect(mockFindOne).not.toHaveBeenCalled();
    expect(mockUpdateById).toHaveBeenCalledWith(
      "transactions",
      777,
      expect.objectContaining({ status: "refunded", refundId: "rfnd_1" }),
      expect.anything(),
    );
  });
});
