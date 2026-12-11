import { jest } from "@jest/globals";

const query = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
  }),
);
const { calculateExamReadiness, listExamReadinessBenchmarks } =
  await import("../services/core/examReadinessService.js");

const paper = {
  id: 12,
  title: "Paper 1",
  season_title: "CGL 2026",
  year: 2026,
  stage_id: 2,
  total_marks: 200,
  category_cutoffs: { UR: 150, SC: 0, ST: "not published" },
  revision_id: "976d8fac-7abf-49f0-879f-3af9251e1078",
};

beforeEach(() => query.mockReset());

test("lists only configured category cutoffs and retains a genuine zero", async () => {
  query.mockResolvedValue({ rows: [paper] });
  expect(await listExamReadinessBenchmarks()).toEqual([
    expect.objectContaining({
      id: 12,
      label: "CGL 2026 · Paper 1",
      categories: ["UR", "SC"],
    }),
  ]);
});
test("does not produce readiness when no benchmark or no saved category is provided", async () => {
  expect(await calculateExamReadiness(22, { category: "UR" })).toBeNull();
  expect(await calculateExamReadiness(22, { benchmarkId: 12 })).toBeNull();
  expect(query).not.toHaveBeenCalled();
});
test("no completed attempts do not become simulated strengths or readiness", async () => {
  query
    .mockResolvedValueOnce({ rows: [paper] })
    .mockResolvedValueOnce({ rows: [{ attempts: 0 }] });
  expect(
    await calculateExamReadiness(22, { benchmarkId: 12, category: "UR" }),
  ).toEqual({
    status: "insufficient-attempts",
    attempts: 0,
    minimumAttempts: 3,
  });
  expect(query.mock.calls[1][1]).toEqual([22, 12, paper.revision_id]);
});
test("compares measured scores to the specified category cutoff", async () => {
  query.mockResolvedValueOnce({ rows: [paper] }).mockResolvedValueOnce({
    rows: [{ attempts: 3, mean_score: "160.12", correct: 24, wrong: 6 }],
  });
  expect(
    await calculateExamReadiness(22, { benchmarkId: 12, category: "UR" }),
  ).toMatchObject({
    status: "measured",
    averageScore: 160.12,
    targetCutoff: 150,
    cutoffMargin: 10.12,
    accuracy: 80,
  });
});
