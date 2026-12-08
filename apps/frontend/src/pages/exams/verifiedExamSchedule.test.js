import { describe, expect, it } from "vitest";
import {
  getVerifiedExamSchedule,
  meaningfulExamDate,
} from "./verifiedExamSchedule.js";
describe("edition-specific official exam dates", () => {
  it("uses published dates only for their own exam and year", () => {
    expect(getVerifiedExamSchedule("ssc-cgl", 2026).entry).toMatchObject({
      date: "30 Sep – 28 Oct 2026",
    });
    expect(getVerifiedExamSchedule("ssc-cgl", 2027).entry).toBeNull();
    expect(getVerifiedExamSchedule("ssc-mts", 2026).entry).toBeNull();
    expect(
      getVerifiedExamSchedule("rrb-ntpc", 2026).officialCalendar,
    ).toBeNull();
  });
  it("lets authoritative dates replace placeholders, not verified database dates", () => {
    expect(meaningfulExamDate("TBA (After Tier I)")).toBe(false);
    expect(meaningfulExamDate("2026-12-03")).toBe(true);
  });
});
