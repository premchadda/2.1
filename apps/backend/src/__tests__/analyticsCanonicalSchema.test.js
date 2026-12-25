import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const query = jest.fn();
const release = jest.fn();
const client = { query, release };
const connect = jest.fn(async () => client);
const toCamel = (row) =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
      v,
    ]),
  );

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query, connect },
    dbHelpers: { toCamel },
  }),
);

const { getQuestionAnalytics } =
  await import("../services/core/analyticsService.js");
const { default: topicAnalytics } =
  await import("../modules/analytics/topicAnalytics.service.js");
const { default: weakAreas } =
  await import("../modules/analytics/weakAreaDetection.service.js");

describe("analytics query schema parity", () => {
  beforeEach(() => {
    query.mockReset();
    release.mockClear();
  });

  it("reads canonical test placements and stored answers without nonexistent legacy columns", async () => {
    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: 6,
            question_text: "Q",
            correct_option: 3,
            subject: "Maths",
            section: "Arithmetic",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 7,
            test_id: 3,
            answers: [
              {
                questionId: 6,
                selectedOption: 0,
                isCorrect: true,
                marksObtained: 2,
                timeSpent: 0,
              },
            ],
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const result = await getQuestionAnalytics({ testId: "3" });
    expect(result).toMatchObject([
      {
        questionId: 6,
        topic: "Arithmetic",
        attemptCount: 1,
        correctCount: 1,
        accuracy: 100,
        timeSpentSeconds: 0,
        totalMarksObtained: 2,
      },
    ]);
    expect(query.mock.calls[0][0]).toContain("FROM test_questions tq");
    expect(query.mock.calls[0][0]).not.toMatch(
      /"testId"|image_url|correct_answer|correct_option/,
    );
    expect(query.mock.calls[0][1]).toEqual([3]);
    expect(query.mock.calls[1][0]).toMatch(/SELECT id, test_id, answers/);
    expect(query.mock.calls[1][0]).not.toMatch(/time_taken|completed_at/);
    expect(query.mock.calls[1][0]).toContain("AND test_id = $1");
    expect(query.mock.calls[1][0]).toContain("is_deleted IS NOT TRUE");
    expect(query.mock.calls[1][1]).toEqual([3]);
  });

  it("groups topic trends by actual stored submission date without counting an attempt once per question", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await topicAnalytics.getPerformanceTrends(4, 30);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("DATE(a.submitted_at)");
    expect(sql).toContain("WHERE EXISTS");
    expect(sql).toContain("SUM(a.correct)");
    expect(sql).toContain("SUM(a.wrong)");
    expect(sql).not.toMatch(/a\.(completed_at|correct_count|wrong_count)/);
    expect(params).toEqual([4, 30]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("uses canonical historical values for personal performance trends", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await weakAreas.getPerformanceTrends(4, { days: 14 });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("DATE(a.submitted_at)");
    expect(sql).toContain("SUM(a.correct)");
    expect(sql).toContain("SUM(a.wrong)");
    expect(sql).toContain("a.is_deleted IS NOT TRUE");
    expect(sql).not.toMatch(/a\.(completed_at|correct_count|wrong_count)/);
    expect(params).toEqual([4, 14]);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
