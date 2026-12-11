import { jest } from "@jest/globals";

const query = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
  }),
);
const {
  calculateExamCountdown,
  generatePersonalizedRoadmap,
  simulateMilestoneTimeMachine,
} = await import("../services/core/studyRoadmapService.js");

beforeEach(() => query.mockReset());

test("does not invent a target date or assume a season from missing inputs", async () => {
  expect(calculateExamCountdown()).toEqual({
    targetExamDate: null,
    daysRemaining: null,
    isUrgent: false,
  });
  expect(await generatePersonalizedRoadmap(1)).toMatchObject({
    status: "choose-season-and-stage",
    subjects: [],
    milestones: [],
  });
  expect(query).not.toHaveBeenCalled();
});

test("shows only scoped syllabus from storage without fabricated learner progress", async () => {
  query.mockResolvedValue({
    rows: [
      {
        title: "Saved season",
        stage_name: "Paper 1",
        exam_date: null,
        subject: "Computer Knowledge",
        topics: ["Binary"],
      },
    ],
  });
  const data = await generatePersonalizedRoadmap(9, {
    seasonId: 12,
    stageId: 3,
    baseAccuracy: 92,
  });
  expect(query.mock.calls[0][1]).toEqual([12, 3]);
  expect(data).toMatchObject({
    status: "syllabus-available",
    targetExam: "Saved season · Paper 1",
    targetExamDate: null,
    totalCompletedHours: null,
    baseAccuracy: null,
    subjects: [{ subject: "Computer Knowledge", topics: ["Binary"] }],
  });
});

test("planning math uses explicit values and does not overwrite zero remaining hours", () => {
  const result = simulateMilestoneTimeMachine(
    { daysRemaining: 1 },
    {
      remainingHours: 0,
      dailyMinutes: ["30", 60, null, -1],
    },
  );
  expect(result.scenarios).toEqual([
    {
      dailyMinutes: 30,
      projectedCompletionDays: 0,
      isFinishedBeforeExam: true,
    },
    {
      dailyMinutes: 60,
      projectedCompletionDays: 0,
      isFinishedBeforeExam: true,
    },
  ]);
  expect(
    simulateMilestoneTimeMachine({}, { dailyMinutes: [30] }).scenarios,
  ).toEqual([]);
});
