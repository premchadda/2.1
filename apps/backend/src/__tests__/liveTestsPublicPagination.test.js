import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const readQuery = jest.fn();
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  readQuery,
}));
jest.unstable_mockModule("../middleware/responseCache.js", () => ({
  default: () => (_req, _res, next) => next(),
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      toCamel: (item) =>
        Object.fromEntries(
          Object.entries(item).map(([key, value]) => [
            key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
            value,
          ]),
        ),
    },
  }),
);
jest.unstable_mockModule("../modules/live/liveMock.routes.js", () => ({
  default: (_req, _res, next) => next(),
}));

const { default: router } = await import("../api/routes/live-tests-public.js");
const handle = router.stack
  .find((layer) => layer.route?.path === "/")
  .route.stack.at(-1).handle;

async function requestList(query = {}) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await handle({ query }, res);
  expect(res.status).not.toHaveBeenCalled();
  return res.json.mock.calls[0][0];
}

describe("public live-test pagination", () => {
  beforeEach(() => readQuery.mockReset());

  it("returns page metadata and quiz fields in one database request", async () => {
    readQuery.mockResolvedValue({
      rows: [
        {
          id: 27,
          title: "Practice quiz",
          test_type: "quiz",
          participants_count: 12,
          live_test_id: 31,
          series_slug: "ssc-cgl",
          live_listing_total: "13",
          content_path: "private/fixture.json",
          review_notes: "Internal fixture note",
          reviewed_by: 11,
          reviewed_at: "2026-01-01",
          state_updated_by: 12,
          deleted_by: 13,
          deleted_reason: "Internal fixture reason",
          shuffle_seed: "internal-fixture-seed",
        },
      ],
    });

    expect(
      await requestList({
        page: "2",
        limit: "10",
        type: "quiz",
        difficulty: "Medium",
      }),
    ).toEqual({
      success: true,
      total: 13,
      count: 1,
      pagination: { page: 2, limit: 10, total: 13, totalPages: 2 },
      data: [
        {
          id: 27,
          title: "Practice quiz",
          testType: "quiz",
          participantsCount: 12,
          liveTestId: 31,
          seriesSlug: "ssc-cgl",
          participants: 12,
          itemType: "quiz",
          isQuiz: true,
        },
      ],
    });
    expect(readQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = readQuery.mock.calls[0];
    expect(params).toEqual(["medium", 10, 10]);
    expect(sql).toContain("LEFT JOIN LATERAL");
    expect(sql).toContain("l.test_id = t.id");
    expect(sql).toContain("NOT COALESCE(l.is_archived, false)");
    expect(sql).toContain("LIMIT 1");
    expect(sql.indexOf("LIMIT $2 OFFSET $3")).toBeLessThan(
      sql.indexOf("FROM attempts"),
    );
  });

  it("exposes only the planned event window and registration identity for a coming soon event", async () => {
    readQuery.mockResolvedValue({
      rows: [
        {
          id: 1036,
          title: "Live announcement",
          type: "live-tests",
          is_live: true,
          is_coming_soon: true,
          status: "published",
          live_test_id: 8,
          total_questions: 100,
          total_marks: 200,
          duration: 135,
          start_time: "2099-01-01T05:57:00Z",
          end_time: "2099-01-01T08:12:00Z",
          sections: [{ duration: 135 }],
          instructions: "hidden",
          live_listing_total: 1,
        },
      ],
    });
    const {
      data: [item],
    } = await requestList();
    expect(item).toMatchObject({
      isComingSoon: true,
      canAttempt: false,
      liveTestId: 8,
      eventWindow: "announced",
      announcementSchedule: { startsAt: "2099-01-01T05:57:00.000Z", endsAt: "2099-01-01T08:12:00.000Z" },
    });
    for (const field of [
      "totalQuestions",
      "totalMarks",
      "duration",
      "startTime",
      "endTime",
      "scheduledAt",
      "sections",
      "instructions",
    ])
      expect(item).not.toHaveProperty(field);
    expect(Object.keys(item.announcementSchedule).sort()).toEqual(["endsAt", "startsAt"]);
  });

  it.each([0, 13])(
    "returns empty data without dropping the %d total",
    async (total) => {
      readQuery.mockResolvedValue({
        rows: [
          {
            id: null,
            title: null,
            participants_count: 0,
            live_listing_total: String(total),
          },
        ],
      });
      expect(await requestList({ page: "9" })).toEqual({
        success: true,
        count: 0,
        total,
        pagination: {
          page: 9,
          limit: 50,
          total,
          totalPages: Math.ceil(total / 50),
        },
        data: [],
      });
      expect(readQuery).toHaveBeenCalledTimes(1);
    },
  );
});
