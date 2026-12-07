import { describe, it, expect } from "vitest";
import { buildTestCategoryPayloadFields } from "../components/questionHelpers.js";

const ROOT = { id: 1, name: "Mock Tests", parentId: null };
const CATEGORY = { id: 11, name: "SSC CGL", parentId: 1 };
const SUBCATEGORY = { id: 12, name: "Tier 1", parentId: 11 };
const LEAF = { id: 13, name: "Full Mock", parentId: 12 };
const FLAT = [ROOT, CATEGORY, SUBCATEGORY, LEAF];

const form = (overrides = {}) => ({
  testCategoryId: "",
  subCategoryLevel1: "",
  subCategoryLevel2: "",
  subCategoryLevel3: "",
  subCategoryLevel4: "",
  ...overrides,
});

describe("buildTestCategoryPayloadFields", () => {
  it("keeps the canonical category id and the child label distinct", () => {
    const result = buildTestCategoryPayloadFields(
      form({
        testCategoryId: "12",
        subCategoryLevel1: "11",
        subCategoryLevel2: "12",
      }),
      FLAT,
    );

    expect(result.testCategoryId).toBe("12");
    expect(result.subCategory).toBe("Tier 1");
    expect(result.subCategory).not.toBe(String(result.testCategoryId));
  });

  it("omits the subcategory when only the category level is selected", () => {
    const result = buildTestCategoryPayloadFields(
      form({ testCategoryId: "11", subCategoryLevel1: "11" }),
      FLAT,
    );

    expect(result).toEqual({ testCategoryId: "11", subCategory: null });
  });

  it("returns empty fields when no category is selected", () => {
    expect(buildTestCategoryPayloadFields(form(), FLAT)).toEqual({
      testCategoryId: null,
      subCategory: null,
    });
  });

  it("uses the deepest selected level as the subcategory label", () => {
    const result = buildTestCategoryPayloadFields(
      form({
        testCategoryId: "13",
        subCategoryLevel1: "11",
        subCategoryLevel2: "12",
        subCategoryLevel3: "13",
      }),
      FLAT,
    );

    expect(result.testCategoryId).toBe("13");
    expect(result.subCategory).toBe("Full Mock");
  });

  it("derives the subcategory from the path when level state is missing", () => {
    expect(
      buildTestCategoryPayloadFields(form({ testCategoryId: "12" }), FLAT),
    ).toEqual({ testCategoryId: "12", subCategory: "Tier 1" });

    expect(
      buildTestCategoryPayloadFields(form({ testCategoryId: "11" }), FLAT),
    ).toEqual({ testCategoryId: "11", subCategory: null });
  });

  it("never copies the category id into subCategory", () => {
    const namedLikeId = { id: 21, name: "21", parentId: 11 };
    const result = buildTestCategoryPayloadFields(
      form({
        testCategoryId: "21",
        subCategoryLevel1: "11",
        subCategoryLevel2: "21",
      }),
      [...FLAT, namedLikeId],
    );

    expect(result.testCategoryId).toBe("21");
    expect(result.subCategory).toBeNull();
  });

  it("ignores level state when the category itself is cleared", () => {
    expect(
      buildTestCategoryPayloadFields(
        form({ testCategoryId: "", subCategoryLevel1: "11" }),
        FLAT,
      ),
    ).toEqual({ testCategoryId: null, subCategory: null });
  });
});
