import { beforeEach, expect, it, jest } from "@jest/globals";

const client = { query: jest.fn() };
const withTransaction = jest.fn((operation) => operation(client));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { withTransaction },
  }),
);
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { error: jest.fn() },
}));
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: jest.fn(),
  admin: jest.fn(),
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  invalidateResponseCache: jest.fn(),
}));

const { default: router } = await import("../api/routes/admin-bulk-ops.js");

const run = async (path, req) => {
  const handler = router.stack
    .find(({ route }) => route?.path === path)
    .route.stack.at(-1).handle;
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await handler(req, res);
  return res;
};

beforeEach(() => client.query.mockReset());

it("reorders shared questions by the selected test placement only", async () => {
  client.query.mockResolvedValue({ rows: [{ id: 4 }, { id: 5 }] });
  const response = await run("/questions/bulk-reorder", {
    body: {
      testId: 3,
      questionOrder: [
        { id: 5, order: 0 },
        { id: 4, order: 1 },
      ],
    },
  });
  expect(response.json).toHaveBeenCalledWith(
    expect.objectContaining({ success: true }),
  );
  expect(client.query.mock.calls[2]).toEqual([
    expect.stringContaining("INSERT INTO test_questions"),
    [3, [5, 4], [1, 2]],
  ]);
  expect(
    client.query.mock.calls.some(([sql]) => sql.includes("UPDATE questions")),
  ).toBe(false);
});

it("rejects a reorder if any selected question is missing", async () => {
  client.query.mockResolvedValue({ rows: [{ id: 4 }] });
  const response = await run("/questions/bulk-reorder", {
    body: { testId: 3, questionOrder: [{ id: 4 }, { id: 9 }] },
  });
  expect(response.status).toHaveBeenCalledWith(400);
  expect(client.query).toHaveBeenCalledTimes(2);
});

it("retires only the explicit test placement and refreshes that test's totals", async () => {
  client.query.mockResolvedValue({ rows: [{ id: 4, is_practice: true }] });
  const response = await run("/questions/:id/convert", {
    params: { id: "4" },
    body: { toPractice: true, testId: 3 },
  });
  expect(response.json).toHaveBeenCalledWith(
    expect.objectContaining({ success: true }),
  );
  expect(client.query.mock.calls).toContainEqual([
    expect.stringContaining("UPDATE test_questions"),
    [3, [4]],
  ]);
  expect(client.query.mock.calls).toContainEqual([
    expect.stringContaining("SET total_questions"),
    [3],
  ]);
  expect(
    client.query.mock.calls.some(([sql]) => sql.includes("SET test_id")),
  ).toBe(false);
});
