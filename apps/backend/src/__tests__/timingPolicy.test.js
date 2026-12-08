import { describe, it, expect } from "@jest/globals";
import {
  applySectionStart,
  computeSectionDeadlines,
  computeContestAttemptDeadline,
  computeServerSectionElapsed,
  deriveSectionStates,
  getSectionAllotments,
  isOverallExpired,
  isSectionalTiming,
  normalizeTimingPolicy,
  resolveSectionStart,
  resolveTimingPolicy,
  validateSectionTimers,
} from "../shared/utils/timingPolicy.js";

describe("timing policy", () => {
  it("shares the timer calculation without letting a contest extend the attempt", () => {
    const startedAt = "2026-12-08T00:00:00.000Z";
    const picker = (durationSeconds, contestEnd) =>
      computeContestAttemptDeadline({
        startedAt,
        durationSeconds,
        contestEnd,
      })?.toISOString();
    expect(picker(60, "2026-12-08T01:00:00.000Z")).toBe(
      "2026-12-08T00:01:00.000Z",
    );
    expect(picker(60, "2026-12-08T00:00:30.000Z")).toBe(
      "2026-12-08T00:00:30.000Z",
    );
    expect(picker(0, "2026-12-08T00:00:30.000Z")).toBe(
      "2026-12-08T00:00:30.000Z",
    );
    expect(picker(60, "invalid")).toBe("2026-12-08T00:01:00.000Z");
    expect(
      computeContestAttemptDeadline({
        startedAt: null,
        durationSeconds: 60,
        contestEnd: "invalid",
      }),
    ).toBeNull();
    expect(
      computeSectionDeadlines(
        { mode: "overall", durationSeconds: 60 },
        startedAt,
      )[0].deadlineAt,
    ).toBe(picker(60));
  });

  it("normalizes defaults and rejects unknown modes", () => {
    expect(normalizeTimingPolicy({})).toMatchObject({
      mode: "overall",
      navigationMode: "free",
      autoSubmit: true,
      allowBackwardNavigation: true,
    });
    expect(normalizeTimingPolicy({ mode: "nonsense" }).mode).toBe("overall");
    expect(normalizeTimingPolicy({ mode: "sectional" }).mode).toBe("sectional");
  });

  it("lets the legacy boolean win over an untouched overall mode", () => {
    expect(
      normalizeTimingPolicy({ mode: "overall", hasSectionalTiming: true }).mode,
    ).toBe("sectional");
    expect(
      normalizeTimingPolicy({ mode: "module", hasSectionalTiming: true }).mode,
    ).toBe("module");
  });

  it("derives backward navigation from the navigation mode", () => {
    expect(
      normalizeTimingPolicy({ navigationMode: "forward_only" })
        .allowBackwardNavigation,
    ).toBe(false);
    expect(
      normalizeTimingPolicy({ navigationMode: "locked" })
        .allowBackwardNavigation,
    ).toBe(false);
    expect(
      normalizeTimingPolicy({ navigationMode: "free" }).allowBackwardNavigation,
    ).toBe(true);
  });

  it("uses configured section time and splits duration otherwise", () => {
    const { allotments } = getSectionAllotments(
      [
        { id: 1, name: "English", time_limit: 600 },
        { id: 2, name: "Maths" },
        { id: 3, name: "Reasoning" },
      ],
      1800,
      "sectional",
    );
    expect(allotments["1"]).toBe(600);
    expect(allotments.English).toBe(600);
    // The remaining 1200s is shared by the two untimed sections.
    expect(allotments["2"]).toBe(600);
    expect(allotments["3"]).toBe(600);
  });

  it("keeps a part timer authoritative across its child sections", () => {
    const { allotments, units } = getSectionAllotments(
      [
        {
          id: 10,
          name: "Part A",
          parent_id: null,
          component_level: "part",
          time_limit: 1200,
        },
        { id: 11, name: "English", parent_id: 10, component_level: "section" },
        { id: 12, name: "Cloze", parent_id: 10, component_level: "section" },
        { id: 20, name: "Part B", parent_id: null, component_level: "part" },
      ],
      1800,
      "part",
    );
    expect(allotments["11"]).toBe(600);
    expect(allotments["12"]).toBe(600);
    expect(allotments["10"]).toBe(1200);
    // Part B receives what Part A did not use.
    expect(allotments["20"]).toBe(600);
    expect(units.map((unit) => unit.name).sort()).toEqual(["Part A", "Part B"]);
  });

  it("resolves a test into a deliverable policy", () => {
    const policy = resolveTimingPolicy(
      { duration: 60, timing_config: { mode: "sectional" } },
      [
        { id: 1, name: "English", time_limit: 1200 },
        { id: 2, name: "Maths" },
      ],
    );
    expect(policy.hasSectionalTiming).toBe(true);
    expect(policy.durationSeconds).toBe(3600);
    expect(policy.sectionAllotments.English).toBe(1200);
    expect(isSectionalTiming(policy)).toBe(true);
  });

  it("delivers no timers in untimed mode", () => {
    const policy = resolveTimingPolicy(
      { duration: 60, timing_config: { mode: "untimed" } },
      [{ id: 1, name: "English", time_limit: 1200 }],
    );
    expect(policy.hasSectionalTiming).toBe(false);
    expect(policy.sectionAllotments).toEqual({});
    expect(policy.units).toEqual([]);
  });

  it("flags only timers beyond their allotment plus tolerance", () => {
    const policy = resolveTimingPolicy(
      { duration: 60, timing_config: { mode: "sectional" } },
      [
        { id: 1, name: "English", time_limit: 600 },
        { id: 2, name: "Maths", time_limit: 600 },
      ],
    );
    expect(validateSectionTimers(policy, { English: 605 })).toBe(null);
    expect(validateSectionTimers(policy, { English: 900 })).toEqual({
      sectionId: "English",
      elapsed: 900,
      allowed: 600,
    });
    expect(validateSectionTimers(policy, { Unknown: 99999 })).toBe(null);
    expect(
      validateSectionTimers(
        { ...policy, mode: "overall", hasSectionalTiming: false },
        { English: 900 },
      ),
    ).toBe(null);
  });

  it("computes server deadlines from recorded section starts", () => {
    const policy = resolveTimingPolicy(
      { duration: 60, timing_config: { mode: "sectional" } },
      [
        { id: 1, name: "English", time_limit: 600 },
        { id: 2, name: "Maths", time_limit: 600 },
      ],
    );
    const startedAt = "2026-12-06T00:00:00.000Z";
    const deadlines = computeSectionDeadlines(
      policy,
      startedAt,
      { 1: "2026-12-06T00:00:00.000Z" },
      new Date("2026-12-06T00:12:00.000Z"),
    );
    const english = deadlines.find((d) => d.sectionId === 1);
    const maths = deadlines.find((d) => d.sectionId === 2);
    expect(english.deadlineAt).toBe("2026-12-06T00:10:00.000Z");
    expect(english.expired).toBe(true);
    expect(english.remainingSeconds).toBe(0);
    expect(maths.deadlineAt).toBe(null);
    expect(maths.expired).toBe(false);
  });

  it("measures server elapsed between successive section starts", () => {
    const policy = resolveTimingPolicy(
      { duration: 60, timing_config: { mode: "sectional" } },
      [
        { id: 1, name: "English", time_limit: 600 },
        { id: 2, name: "Maths", time_limit: 600 },
      ],
    );
    const elapsed = computeServerSectionElapsed(
      policy,
      {
        1: "2026-12-06T00:00:00.000Z",
        2: "2026-12-06T00:08:00.000Z",
      },
      new Date("2026-12-06T00:20:00.000Z"),
    );
    expect(elapsed).toEqual({ 1: 480, 2: 720 });
  });

  it("gates section starts by navigation mode", () => {
    const sections = [
      { id: 1, name: "English", time_limit: 600 },
      { id: 2, name: "Maths", time_limit: 600 },
    ];
    const forward = resolveTimingPolicy(
      {
        duration: 60,
        timing_config: { mode: "sectional", navigationMode: "forward_only" },
      },
      sections,
    );
    const meta = { sectionStarts: { 2: "2026-12-06T00:00:00.000Z" } };
    expect(resolveSectionStart(forward, meta, "1").allowed).toBe(false);
    expect(resolveSectionStart(forward, meta, "2").allowed).toBe(true);

    const free = resolveTimingPolicy(
      {
        duration: 60,
        timing_config: { mode: "sectional", navigationMode: "free" },
      },
      sections,
    );
    expect(resolveSectionStart(free, meta, "1").allowed).toBe(true);
  });

  it("derives and persists section lifecycle states", () => {
    const policy = resolveTimingPolicy(
      { duration: 60, timing_config: { mode: "sectional" } },
      [
        { id: 1, name: "English", time_limit: 600 },
        { id: 2, name: "Maths", time_limit: 600 },
      ],
    );
    const meta = applySectionStart(
      { attemptStartedAt: "2026-12-06T00:00:00.000Z" },
      policy,
      "1",
      "2026-12-06T00:00:00.000Z",
    );
    expect(meta.sectionStarts["1"]).toBe("2026-12-06T00:00:00.000Z");
    expect(meta.sectionStates["1"]).toBe("active");
    expect(meta.sectionStates["2"]).toBe("pending");

    const advanced = applySectionStart(
      meta,
      policy,
      "2",
      "2026-12-06T00:05:00.000Z",
    );
    expect(advanced.sectionStates["1"]).toBe("completed");
    expect(advanced.sectionStates["2"]).toBe("active");

    // Duplicate start keeps the first timestamp (idempotent under retries).
    const duplicate = applySectionStart(
      advanced,
      policy,
      "2",
      "2026-12-06T00:09:00.000Z",
    );
    expect(duplicate.sectionStarts["2"]).toBe("2026-12-06T00:05:00.000Z");

    const expired = deriveSectionStates(
      policy,
      advanced,
      new Date("2026-12-06T00:30:00.000Z"),
    );
    expect(expired["2"]).toBe("expired");
  });

  it("detects overall expiry from the server clock with pause credit", () => {
    const policy = resolveTimingPolicy({ duration: 60 }, []);
    expect(
      isOverallExpired(policy, "2026-12-06T00:00:00.000Z", {
        now: new Date("2026-12-06T01:00:00.000Z"),
      }),
    ).toBe(false);
    expect(
      isOverallExpired(policy, "2026-12-06T00:00:00.000Z", {
        now: new Date("2026-12-06T01:02:00.000Z"),
      }),
    ).toBe(true);
    expect(
      isOverallExpired(policy, "2026-12-06T00:00:00.000Z", {
        pausedSeconds: 600,
        now: new Date("2026-12-06T01:02:00.000Z"),
      }),
    ).toBe(false);
  });
});
