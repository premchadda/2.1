import { describe, it, expect } from "vitest";
import {
  getIndicativeFallbackFields,
  resolveExamSyllabus,
} from "../shared/config/examFallbackContent";

const staticContent = {
  overview: "Curated overview",
  basicEligibility: "Graduation",
  basicAgeLimit: "18-32",
  selectionProcess: "Tier 1 → Tier 2",
  syllabus: ["Quant", "English"],
};

describe("getIndicativeFallbackFields", () => {
  it("marks every displayed field as indicative when the DB has no exam info", () => {
    expect(getIndicativeFallbackFields(null, staticContent)).toEqual([
      "overview",
      "eligibility",
      "age limit",
      "selection process",
      "syllabus",
    ]);
  });

  it("marks nothing when the DB provides all displayed fields", () => {
    const dynamicInfo = {
      description: "DB overview",
      eligibility: "DB eligibility",
      ageLimit: "20-30",
      selectionProcess: "Prelims → Mains",
      syllabus: ["GS"],
    };
    expect(getIndicativeFallbackFields(dynamicInfo, staticContent)).toEqual([]);
  });

  it("marks only the fields the DB is missing", () => {
    const dynamicInfo = {
      description: "DB overview",
      eligibility: "DB eligibility",
    };
    expect(getIndicativeFallbackFields(dynamicInfo, staticContent)).toEqual([
      "age limit",
      "selection process",
      "syllabus",
    ]);
  });

  it("does not count empty guide values as content", () => {
    expect(
      getIndicativeFallbackFields(
        {
          description: "x",
          eligibility: "y",
          ageLimit: "z",
          selectionProcess: "s",
        },
        { ...staticContent, syllabus: [] },
      ),
    ).toEqual([]);
  });

  it("returns nothing when there is no guide content at all", () => {
    expect(getIndicativeFallbackFields(null, null)).toEqual([]);
  });
});

describe("resolveExamSyllabus", () => {
  const guide = { tier1: [{ subject: "Reasoning", questions: 25 }] };

  it("keeps published syllabus text instead of rendering an empty tier table", () => {
    expect(
      resolveExamSyllabus(" Quantitative aptitude\nGeneral awareness ", guide),
    ).toEqual({
      text: "Quantitative aptitude\nGeneral awareness",
    });
  });

  it("uses curated tiers when the published syllabus is empty", () => {
    expect(resolveExamSyllabus("  ", guide)).toMatchObject(guide);
    expect(
      getIndicativeFallbackFields({ syllabus: "  " }, { syllabus: guide }),
    ).toContain("syllabus");
  });

  it("accepts published tier arrays and ignores unusable shapes", () => {
    expect(resolveExamSyllabus({ tier2: ["Published"] }, guide).tier2).toEqual([
      "Published",
    ]);
    expect(resolveExamSyllabus({ tier1: "invalid" })).toEqual({});
  });
});
