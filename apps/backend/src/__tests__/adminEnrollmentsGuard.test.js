import { jest, describe, it, expect } from "@jest/globals";

// Route construction imports postgres-helpers; stub it so the suite never
// opens a real connection.
const poolStub = {
  query: jest.fn(),
  connect: jest.fn(() => ({ query: jest.fn(), release: jest.fn() })),
  end: jest.fn(),
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: poolStub,
    dbHelpers: new Proxy({}, { get: () => jest.fn() }),
  }),
);

const enrollmentsAdminRoutes = (
  await import("../api/routes/enrollments-admin.js")
).default;
const { restrictAdminOrigin, validateAdminApiKey } =
  await import("../middleware/origin.middleware.js");
const { protect, admin } = await import("../middleware/auth.middleware.js");
const { loadAdminPermissions, requireAdminPermission } =
  await import("../middleware/admin-permission.middleware.js");
const { validateCsrfToken } = await import("../middleware/csrf.middleware.js");
const { adminLimiter } = await import("../middleware/rateLimiterFactory.js");

const middlewareHandlers = () =>
  enrollmentsAdminRoutes.stack
    .filter((layer) => !layer.route)
    .map((layer) => layer.handle);

describe("/api/enrollments admin mount guard chain", () => {
  it("applies the canonical admin pipeline in order", () => {
    const handlers = middlewareHandlers();
    const chain = [
      restrictAdminOrigin,
      validateAdminApiKey,
      protect,
      admin,
      adminLimiter,
      validateCsrfToken,
      loadAdminPermissions,
      requireAdminPermission,
    ];
    const indexes = chain.map((fn) => handlers.indexOf(fn));
    expect(indexes).not.toContain(-1);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
  });

  it("registers no route handler before the authorization chain", () => {
    const firstRoute = enrollmentsAdminRoutes.stack.findIndex(
      (layer) => layer.route,
    );
    expect(firstRoute).toBeGreaterThan(0);
    const handlersBefore = enrollmentsAdminRoutes.stack
      .slice(0, firstRoute)
      .filter((layer) => !layer.route)
      .map((layer) => layer.handle);
    expect(handlersBefore).toContain(restrictAdminOrigin);
    expect(handlersBefore).toContain(protect);
    expect(handlersBefore).toContain(loadAdminPermissions);
    expect(handlersBefore).toContain(requireAdminPermission);
  });
});
