import { describe, expect, it } from "vitest";
import SECTION_PRESETS, {
  buildSectionPresetPayload,
} from "../../../../shared/config/sectionPresets.js";

const preset = (id) => SECTION_PRESETS.find((entry) => entry.id === id);
const total = (entries, field) =>
  entries.reduce((sum, entry) => sum + entry[field], 0);

describe("shared section preset catalog", () => {
  it("retains distinct, complete definitions for both admin workflows", () => {
    const ids = SECTION_PRESETS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const blueprint of SECTION_PRESETS) {
      expect(blueprint.exam).toBeTruthy();
      expect(blueprint.sections.length).toBeGreaterThan(0);
      expect(new Set(blueprint.sections.map((s) => s.name)).size).toBe(
        blueprint.sections.length,
      );
      for (const section of blueprint.sections) {
        expect(section.time_limit).toBeGreaterThan(0);
        expect(section.total_marks).toBe(
          section.expected_questions * section.marks_per_question,
        );
      }
    }
  });

  it("matches the 2026 CGL Paper I clocks and qualifying modules", () => {
    const paper = preset("ssc-cgl-tier-2-paper-1");
    const rows = buildSectionPresetPayload(paper, 6);
    expect(rows.map((s) => s.display_order)).toEqual([7, 8, 9, 10, 11, 12]);
    expect(rows.map((s) => s.time_limit)).toEqual([
      1800, 1800, 2400, 1200, 900, 900,
    ]);
    expect(rows.map((s) => s.duration)).toEqual([30, 30, 40, 20, 15, 15]);
    expect(rows.map((s) => s.is_qualifying)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
    expect(rows.map((s) => s.negative_marks)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(
      total(
        rows.filter((s) => !s.is_qualifying),
        "total_marks",
      ),
    ).toBe(390);
    expect(total(rows, "total_marks")).toBe(450);
    expect(total(rows, "duration")).toBe(150);
    expect(paper.sections[0]).not.toHaveProperty("display_order");
  });

  it("keeps CHSL timings distinct from CGL and lists Paper III separately", () => {
    const chsl = buildSectionPresetPayload(preset("ssc-chsl-tier-2-session-1"));
    expect(chsl.map((s) => s.expected_questions)).toEqual([30, 30, 40, 20, 15]);
    expect(chsl.map((s) => s.duration)).toEqual([30, 30, 40, 20, 15]);
    expect(chsl[4].is_qualifying).toBe(true);
    expect(preset("ssc-cgl-tier-2-paper-3").sections).toEqual([
      expect.objectContaining({
        paper: "Paper-III",
        expected_questions: 100,
        total_marks: 200,
        negative_marks: 0.5,
        time_limit: 7200,
      }),
    ]);
  });

  it("separates the 2025 and 2026 CPO formats", () => {
    const older = preset("ssc-cpo-paper-2");
    const current = preset("ssc-cpo-2026-paper-2");
    expect(older.label).toContain("2025");
    expect(total(older.sections, "expected_questions")).toBe(200);
    expect(current.sections.map((s) => s.expected_questions)).toEqual([
      20, 20, 20, 100,
    ]);
    expect(current.sections.map((s) => s.time_limit)).toEqual([
      1200, 1200, 1200, 3600,
    ]);
    expect(current.sections.every((s) => s.negative_marks === 0.5)).toBe(true);
    expect(
      total(preset("ssc-cpo-2026-paper-1").sections, "expected_questions"),
    ).toBe(100);
  });

  it("does not invent ALP 2026 subject quotas or include current affairs", () => {
    expect(preset("rrb-alp-2026-cbt-1").sections).toEqual([
      expect.objectContaining({
        name: "Mathematics, Mental Ability & General Science",
        expected_questions: 75,
        time_limit: 3600,
      }),
    ]);
    expect(preset("rrb-alp-cbt-2-part-b").sections[0].is_qualifying).toBe(true);
  });
});

describe("cycle and paper coverage", () => {
  it("keeps the four CGL schemes separate, with the official Paper I split", () => {
    const cgl = SECTION_PRESETS.filter((entry) => entry.exam === "CGL");
    expect(cgl.map((entry) => entry.id)).toEqual([
      "ssc-cgl-tier-1",
      "ssc-cgl-tier-2-paper-1",
      "ssc-cgl-tier-2-paper-2",
      "ssc-cgl-tier-2-paper-3",
    ]);
    expect(
      cgl.every((entry) => entry.cycleYear === 2026 && entry.syllabusReference),
    ).toBe(true);
    expect(
      cgl[1].sections.map((section) => section.expected_questions),
    ).toEqual([30, 30, 45, 25, 20, 0]);
  });

  it("separates the three Selection Post levels with identical clocks but distinct syllabus references", () => {
    const entries = SECTION_PRESETS.filter(
      (entry) => entry.exam === "Selection Post",
    );
    expect(entries.map((entry) => entry.variant)).toEqual([
      "matriculation",
      "higher-secondary",
      "graduate",
    ]);
    expect(new Set(entries.map((entry) => entry.syllabusReference)).size).toBe(
      3,
    );
    for (const entry of entries) {
      expect(entry.sections.map((section) => section.time_limit)).toEqual([
        900, 900, 900, 900,
      ]);
      expect(total(entry.sections, "expected_questions")).toBe(100);
      expect(total(entry.sections, "total_marks")).toBe(200);
      expect(
        entry.sections.every((section) => section.negative_marks === 0.5),
      ).toBe(true);
    }
  });

  it("separates JE disciplines, Technician grades and police posts", () => {
    const je = SECTION_PRESETS.filter(
      (entry) => entry.exam_category === "RRB" && entry.exam === "JE",
    );
    expect(je).toHaveLength(6);
    expect(je[0].sections.map((section) => section.expected_questions)).toEqual(
      [30, 25, 15, 30],
    );
    for (const entry of je.slice(1)) {
      expect(entry.timingMode).toBe("shared");
      expect(entry.paperDurationMinutes).toBe(120);
      expect(
        entry.sections.map((section) => section.expected_questions),
      ).toEqual([15, 15, 10, 10, 100]);
      expect(entry.sections[4].name).toContain(entry.label.split(" — ")[1]);
    }
    const questions = (id) =>
      preset(id).sections.map((section) => section.expected_questions);
    expect(questions("rrb-technician-cen-02-2025-grade-1")).toEqual([
      10, 15, 20, 20, 35,
    ]);
    expect(questions("rrb-technician-cen-02-2025-grade-3")).toEqual([
      25, 25, 40, 10,
    ]);
    expect(questions("delhi-police-hc-awo-tpo-2025-cbe")).toEqual([
      20, 25, 25, 20, 10,
    ]);
    expect(questions("delhi-police-hc-ministerial-2025-cbe")).toEqual([
      20, 20, 25, 25, 10,
    ]);
    expect(preset("rpf-constable-si").source).not.toBe(
      preset("rpf-constable-2024-cbt").source,
    );
  });

  it("keeps official references in admin metadata, not the section write payload", () => {
    const entry = preset("rrb-technician-cen-02-2025-grade-1");
    const [section] = buildSectionPresetPayload(entry, 5);
    expect(section.display_order).toBe(6);
    expect(entry.syllabusReference).toBeTruthy();
    expect(entry.source).toMatch(/^https:/);
    expect(section.instructions).toBe(entry.description);
    expect(section).not.toHaveProperty("timingMode");
    expect(section).not.toHaveProperty("cycleYear");
  });
});
