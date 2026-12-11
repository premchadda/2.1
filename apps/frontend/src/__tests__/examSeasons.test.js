import { describe, expect, it } from "vitest";
import {
  listExamYears,
  mergeExamSeasonYears,
  selectExamSeasons,
} from "../shared/utils/examSeasons.js";

const seasons = [
  { exam_id: 10, exam_code: "ssc_cgl", year: 2025, vacancy_total: 3 },
  { exam_id: 11, exam_code: "ssc_chsl", year: 2030, vacancy_total: 50 },
  {
    exam_id: 10,
    exam_code: "ssc_cgl",
    year: 2029,
    vacancy_total: 0,
    exam_date: "2029-11-18",
  },
  { exam_id: 10, exam_code: "ssc_cgl", year: 2029, vacancy_total: 41 },
  { exam_id: 10, exam_code: "ssc_cgl", year: "unknown" },
];

describe("Exam Season years", () => {
  it("selects an exam by code or numeric ID and sorts distinct years newest first", () => {
    expect(
      selectExamSeasons(seasons, "SSC-CGL").map((row) => row.year),
    ).toEqual([2029, 2025]);
    expect(selectExamSeasons(seasons, "10")).toEqual(
      selectExamSeasons(seasons, "SSC-CGL"),
    );
    expect(selectExamSeasons(seasons, undefined)).toEqual([]);
  });

  it("prefers season facts, preserves supplemental data, and leaves missing dates absent", () => {
    const legacy = {
      2029: { vacancy: 12, cutoff: { UR: 120 } },
      2022: { vacancy: 17 },
      unknown: {},
    };
    const years = mergeExamSeasonYears(selectExamSeasons(seasons, 10), legacy);
    expect(listExamYears(years)).toEqual(["2029", "2025", "2022"]);
    expect(years[2029]).toMatchObject({
      vacancy: 0,
      tier1ExamDate: "2029-11-18",
      cutoff: { UR: 120 },
    });
    expect(years[2029]).not.toHaveProperty("applicationStart");
    expect(years[2022]).toEqual({ vacancy: 17, year: "2022" });
  });
});
