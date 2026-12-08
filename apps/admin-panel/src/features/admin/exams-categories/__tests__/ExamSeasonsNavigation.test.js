import { describe, expect, it } from "vitest";
import {
  getNavItemByPath,
  getSearchNavItems,
} from "../../../../shared/config/adminNavConfig";

describe("Exam seasons navigation", () => {
  it("registers the season editor under Exams & Categories", () => {
    const item = getNavItemByPath("/admin/exam-seasons");
    expect(item?.id).toBe("exam-seasons");
    expect(item?.category).toBe("Exams & Categories");
    expect(
      getSearchNavItems().some((entry) => entry.id === "exam-seasons"),
    ).toBe(true);
  });
});
