import { describe, expect, it, jest } from "@jest/globals";
import {
  isCurriculumSubject,
  resolveImportedSubject,
  studyListingSources,
} from "../shared/utils/curriculum-subjects.js";

describe("curriculum subjects vs section and group labels", () => {
  it("keeps real grouped subjects and hides only the label rows and their duplicate material cards", () => {
    const subjects = [
      { id: 1, slug: "general-intelligence-and-reasoning" },
      { id: 4, slug: "history", subject_group: "General Knowledge" },
      { id: 8, slug: "physics", subject_group: "General Science" },
      { id: 11, slug: "static-gk", subject_group: "General Knowledge" },
      {
        id: 19,
        slug: "finance-and-economics",
        subject_group: "Specialized Papers",
      },
      { id: 169, slug: "general-awareness" },
      { id: 173, slug: "logical-reasoning" },
      { id: 177, slug: "gk" },
    ];
    const materials = [
      { id: 4, subject_id: "177" },
      { id: 5, subjectId: 173 },
      { id: 6, subjectId: 4 },
      { id: 7, title: "General Awareness revision notes" },
    ];
    const listings = studyListingSources(subjects, materials);
    expect(listings.subjects.map(({ id }) => id)).toEqual([1, 4, 8, 11, 19]);
    expect(listings.materials.map(({ id }) => id)).toEqual([6, 7]);
    expect(isCurriculumSubject({ title: "General Science" })).toBe(false);
  });

  const repos = () => ({
    find: jest.fn(
      async (key) =>
        ({
          "general-intelligence-and-reasoning": 1,
          "quantitative-aptitude": 2,
        })[key] ?? null,
    ),
    create: jest.fn(async () => 42),
    findById: jest.fn(
      async (id) =>
        ({
          4: { id: 4, slug: "history" },
          169: { id: 169, slug: "general-awareness" },
          173: { id: 173, slug: "logical-reasoning" },
          177: { id: 177, slug: "gk" },
        })[id],
    ),
  });

  it("looks up existing curriculum for sections without creating subjects", async () => {
    const deps = { ...repos(), section: true, strict: false };
    expect(await resolveImportedSubject("Logical Reasoning", deps)).toBe(1);
    expect(
      await resolveImportedSubject("General Intelligence & Reasoning", deps),
    ).toBe(1);
    expect(await resolveImportedSubject(173, deps)).toBe(1);
    expect(await resolveImportedSubject("math", deps)).toBe(2);
    expect(await resolveImportedSubject(4, deps)).toBe(4);
    expect(
      await resolveImportedSubject("some imported section", deps),
    ).toBeNull();
    expect(deps.create).not.toHaveBeenCalled();
  });

  it("does not use umbrella subjects as taxonomy, even on explicit question values", async () => {
    const deps = repos();
    for (const value of [
      "GA",
      "General Awareness",
      "gk",
      "GS",
      "General Science",
      169,
      177,
    ]) {
      expect(
        await resolveImportedSubject(value, { ...deps, section: true }),
      ).toBeNull();
      expect(await resolveImportedSubject(value, deps)).toBeNull();
    }
    expect(deps.create).not.toHaveBeenCalled();
  });

  it("keeps strict question imports find-only and non-strict explicit content creation", async () => {
    const deps = repos();
    expect(
      await resolveImportedSubject("New specialty", { ...deps, strict: true }),
    ).toBeNull();
    expect(deps.create).not.toHaveBeenCalled();
    expect(await resolveImportedSubject("New specialty", deps)).toBe(42);
    expect(deps.create).toHaveBeenCalledWith("new-specialty");
  });
});
