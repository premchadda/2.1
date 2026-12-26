import { jest } from "@jest/globals";
const query = jest.fn();
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getServicePool: () => ({ query }),
}));
const { authorizeLiveRoom } = await import("../infrastructure/websocket/liveRoomAccess.js");

beforeEach(() => query.mockReset());

test("room lookup uses actual migration-186 attempts/capacity schema with explicit caller binding", async () => {
  query.mockResolvedValue({ rows: [{id: 77, allowed: true}] });
  await expect(authorizeLiveRoom("tst_fixture", 42)).resolves.toEqual({id: 77, allowed: true});
  const [sql, params] = query.mock.calls[0];
  expect(sql).toContain("a.user_id = $4");
  expect(sql).toContain("a.test_id = lt.test_id");
  expect(sql).toContain("metadata->>'liveSessionId'");
  expect(sql).toContain("trstprep_internal.live_registration_has_capacity");
  expect(sql).not.toContain("live_test_registrations");
  expect(sql).not.toContain("lt.*");
  expect(params).toEqual(["tst_fixture", "fixture", null, 42]);
});

test("rejects invalid callers without querying service role and lets database failures fail closed", async () => {
  await expect(authorizeLiveRoom("test", null)).resolves.toBeNull();
  await expect(authorizeLiveRoom("x".repeat(256), 42)).resolves.toBeNull();
  expect(query).not.toHaveBeenCalled();
  query.mockRejectedValue(new Error("database unavailable"));
  await expect(authorizeLiveRoom("1", 42)).rejects.toThrow("database unavailable");
});
