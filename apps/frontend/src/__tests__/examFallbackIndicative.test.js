import { describe, expect, it } from "vitest";
import {
  getPublishedExamContent,
  getPublishedExamDates,
  getPublishedExamStatus,
  mergeExamSeasonYears,
} from "../shared/utils/examSeasons.js";

describe("published exam facts", () => {
  it("does not inherit eligibility, dates, pattern, or posts from an unscoped exam", () => {
    const exam = {
      description: "General overview",
      eligibility: "A different cycle",
      age_limit: "18–32",
      syllabus: "Unscoped syllabus",
      examPattern: { tiers: ["Old exam pattern"] },
      metadata: { posts: ["Older post"], importantDates: "Past exam" },
    };
    expect(getPublishedExamContent(exam, { metadata: {} })).toMatchObject({
      overview: "General overview",
      basicEligibility: undefined,
      basicAgeLimit: undefined,
      syllabus: {},
      pattern: undefined,
      examDate: undefined,
      posts: [],
      notificationUrl: null,
    });
    expect(getPublishedExamDates(undefined)).toEqual([]);
  });

  it("uses selected DB cycle data without copying it to another year", () => {
    const year = mergeExamSeasonYears([
      {
        year: 2026,
        exam_date: "2026-12-03",
        notification_url: "https://ssc.gov.in/notice",
        notification_date: "2026-11-29",
        metadata: {
          eligibility: "Graduate",
          exam_date_label: "Computer-based exam",
          syllabus: ["Arithmetic", "English"],
        },
      },
      { year: 2027 },
    ]);
    expect(getPublishedExamContent(null, year[2026])).toMatchObject({
      basicEligibility: "Graduate",
      examDateLabel: "Computer-based exam",
      syllabus: { text: "Arithmetic\nEnglish" },
    });
    expect(getPublishedExamDates(year[2026])).toEqual([
      { event: "Notification", date: "2026-11-29", source: "https://ssc.gov.in/notice" },
      { event: "Computer-based exam", date: "2026-12-03", source: null },
    ]);
    expect(getPublishedExamDates(year[2027])).toEqual([]);
  });

  it("preserves verified date ranges, ignores non-web links, and doesn't mark a future result declared", () => {
    const cycle = {
      tier1ExamDate: "2026-12-03",
      resultDate: "2027-02-10",
      importantDates: [
        { event: "Tier I", date: "3–31 Dec 2026", source: "https://ssc.gov.in/schedule" },
      ],
      applicationUrl: "javascript:alert(1)",
    };
    expect(getPublishedExamDates(cycle).filter((item) => /tier|exam/i.test(item.event))).toEqual([
      { event: "Tier I", date: "3–31 Dec 2026", source: "https://ssc.gov.in/schedule", status: undefined },
    ]);
    expect(getPublishedExamContent(null, cycle).applicationUrl).toBeNull();
    expect(getPublishedExamStatus(cycle, new Date("2026-12-11T10:00:00Z"))).toBeNull();
  });
});
