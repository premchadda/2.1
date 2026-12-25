import { jest, beforeEach, describe, expect, it } from "@jest/globals";

const query = jest.fn();
const invalidate = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
  }),
);
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: invalidate,
}));
jest.unstable_mockModule("../modules/ranking/normalization.service.js", () => ({
  runNormalization: jest.fn(),
}));

const { default: adminRouter } = await import("../api/routes/admin-stage2.js");
const { default: publicRouter } = await import("../api/routes/kb-public.js");
const { requireAdminPermission } =
  await import("../middleware/admin-permission.middleware.js");
const handler = (router, path, method) =>
  router.stack
    .find((layer) => layer.route?.path === path && layer.route.methods[method])
    .route.stack.at(-1).handle;
const patch = handler(adminRouter, "/study-links/:id/verification", "patch");
const create = handler(adminRouter, "/study-links", "post");
const publicList = handler(
  publicRouter,
  "/questions/:questionId/study-links",
  "get",
);

const invoke = (route, req) =>
  new Promise((resolve, reject) => {
    let status = 200;
    const res = {
      status(code) {
        status = code;
        return this;
      },
      json(body) {
        resolve({ status, body });
        return this;
      },
    };
    route(req, res, (error) => (error ? reject(error) : resolve({ status })));
  });

describe("Stage2 persisted study-link verification", () => {
  beforeEach(() => {
    query.mockReset();
    invalidate.mockReset().mockResolvedValue(undefined);
  });

  it("keeps creation draft by default and validates explicit verification in the same statement", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: "1", is_verified: false }] });
    const result = await invoke(create, {
      user: { id: 5 },
      body: {
        questionId: 9,
        linkType: "book",
        studyMaterialId: 8,
        label: "Chapter 1",
      },
    });
    expect(result.status).toBe(201);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("WHERE NOT l.is_verified OR");
    expect(sql).toContain("public.study_materials");
    expect(params[9]).toBe(false);
  });

  it("only changes exact persisted row, requires literal boolean and invalidates public cache", async () => {
    const invalid = await invoke(patch, {
      params: { id: "3" },
      body: { isVerified: "true" },
    });
    expect(invalid.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValueOnce({ rows: [{ id: "3", is_verified: true }] });
    const result = await invoke(patch, {
      params: { id: "3" },
      body: { isVerified: true },
    });
    expect(result.body.data.is_verified).toBe(true);
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual([3, true]);
    expect(sql).toContain("WHERE l.id = $1");
    expect(sql).toContain("NOT $2::boolean OR");
    expect(sql).toContain("public.subject_videos");
    expect(sql).toContain("published_revision_id");
    expect(invalidate).toHaveBeenCalledWith("kb-public");
  });

  it("rejects invalid persisted target, distinguishes absent record, permits unverify", async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "3" }] });
    expect(
      (await invoke(patch, { params: { id: "3" }, body: { isVerified: true } }))
        .status,
    ).toBe(400);
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    expect(
      (
        await invoke(patch, {
          params: { id: "4" },
          body: { isVerified: false },
        })
      ).status,
    ).toBe(404);
    expect(invalidate).not.toHaveBeenCalled();
    query.mockResolvedValueOnce({ rows: [{ id: "3", is_verified: false }] });
    expect(
      (
        await invoke(patch, {
          params: { id: "3" },
          body: { isVerified: false },
        })
      ).body.data.is_verified,
    ).toBe(false);
  });

  it("retains content edit authority; tests-only admin cannot acquire new privilege", async () => {
    const base = {
      path: "/stage2/study-links/3/verification",
      method: "PATCH",
      body: { isVerified: true },
      baseUrl: "/api/admin",
    };
    const next = jest.fn();
    const denied = await invoke(
      (req, res) => requireAdminPermission(req, res, next),
      { ...base, user: { isAdmin: true, permissions: ["tests:*"] } },
    );
    expect(denied.status).toBe(403);
    expect(next).not.toHaveBeenCalled();
    await invoke(
      (req, res, done) =>
        requireAdminPermission(req, res, () => {
          next();
          done();
        }),
      { ...base, user: { isAdmin: true, permissions: ["content:edit"] } },
    );
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("serves only verified active targets with a canonical material public ID, not a guessed numeric path", async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: "1", study_target_id: "stm_123" }],
    });
    const result = await invoke(publicList, { params: { questionId: "9" } });
    expect(result.body.data[0].study_target_id).toBe("stm_123");
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual([9]);
    expect(sql).toContain("l.is_verified = true");
    expect(sql).toContain("THEN sm.public_id ELSE NULL END AS study_target_id");
    expect(sql).toContain("is_deleted IS NOT TRUE");
    expect(sql).toContain("d.published_revision_id");
  });
});
