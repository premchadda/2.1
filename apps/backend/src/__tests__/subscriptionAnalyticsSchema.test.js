import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const query = jest.fn();
const findTestByIdentifier = jest.fn();
const dbHelpers = {};
const hasFeature = jest.fn();
const hasActiveProPass = jest.fn();
const middleware = (_req, _res, next) => next();

jest.unstable_mockModule("../services/SubscriptionService.js", () => ({
  default: { hasFeature, hasActiveProPass },
  FEATURES: { ANALYTICS_DETAILED: "analytics" },
  FREE_LIMITS: {},
}));
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: middleware,
  admin: middleware,
}));
jest.unstable_mockModule("../middleware/origin.middleware.js", () => ({
  restrictAdminOrigin: middleware,
  validateAdminApiKey: middleware,
}));
jest.unstable_mockModule("../middleware/csrf.middleware.js", () => ({
  validateCsrfToken: middleware,
}));
jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    loadAdminPermissions: middleware,
    requireAdminPermission: () => middleware,
  }),
);
jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  auditMiddleware: () => middleware,
}));
jest.unstable_mockModule("../middleware/rateLimiterFactory.js", () => ({
  adminLimiter: middleware,
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
    dbHelpers,
  }),
);

jest.unstable_mockModule("../shared/utils/test-utils.js", () => ({
  findTestByIdentifier,
}));

const { default: router } = await import("../api/routes/subscriptions.js");
const handler = router.stack
  .find(
    (layer) =>
      Array.isArray(layer.route?.path) &&
      layer.route.path.includes("/analytics/:testId"),
  )
  .route.stack.at(-1).handle;

describe("subscription analytics canonical attempt columns", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    hasFeature.mockResolvedValue(true);
    findTestByIdentifier.mockResolvedValue(null);
    hasActiveProPass.mockResolvedValue(false);
    query.mockResolvedValue({
      rows: [
        {
          tests_taken: "1",
          total_attempts: "2",
          total_correct: "1",
          total_wrong: "1",
          total_unattempted: "1",
          avg_score: "-12.5",
          avg_accuracy: "50",
          total_time: "61",
        },
      ],
    });
  });

  const response = () => {
    const res = { json: jest.fn(), status: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
  };

  it("uses existing columns and does not add both aliases for one attempt", async () => {
    const res = response();
    await handler({ user: { id: 7 }, params: { testId: 12 } }, res);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain(
      "GREATEST(COALESCE(time_spent, 0), COALESCE(total_time_spent, 0), 0)",
    );
    expect(sql).not.toMatch(
      /\b(?:time_taken|correct_count|wrong_count|unattempted_count|percentage)\b/,
    );
    expect(sql).toContain("is_deleted IS NOT TRUE");
    expect(params).toEqual([7, 12]);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        avgScore: -12.5,
        totalTimeSpent: 61,
      }),
    );
  });

  it.each(["tst_12345678-1234-1234-1234-123456789abc", "adaptive-mock"])(
    "resolves test identifier %s to the internal integer FK",
    async (testId) => {
      findTestByIdentifier.mockResolvedValueOnce({ id: 12 });
      const res = response();
      await handler({ user: { id: 7 }, params: { testId } }, res);
      expect(findTestByIdentifier).toHaveBeenCalledWith(testId, dbHelpers);
      expect(query.mock.calls[0][1]).toEqual([7, 12]);
      expect(res.status).not.toHaveBeenCalled();
    },
  );

  it.each(["unknown-test", "2147483648", "-1"])(
    "returns 400 instead of passing unresolvable testId %s to attempts SQL",
    async (testId) => {
      const res = response();
      await handler({ user: { id: 7 }, params: { testId } }, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(query).not.toHaveBeenCalled();
    },
  );

  it("rejects users without analytics entitlement before accessing attempt data", async () => {
    hasFeature.mockResolvedValue(false);
    const res = response();
    await handler({ user: { id: 7 }, params: {} }, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(query).not.toHaveBeenCalled();
  });
});
