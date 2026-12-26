import { describe, it, expect, vi, afterEach } from "vitest";
import {
  findChapterIndex,
  readStudyStorage,
  writeStudyStorage,
  getStudyProgressMap,
} from "../pages/study/studyMaterialUtils";

describe("study routing and resilient local progress", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  it("prioritizes explicit chapter ID/slug over unrelated positional index", () => {
    const chapters = [
      { id: 50 },
      { id: 40 },
      { id: 30 },
      { id: 2, slug: "chapter-two" },
    ];
    expect(findChapterIndex(chapters, "2")).toBe(3);
    expect(findChapterIndex(chapters, "chapter-two")).toBe(3);
    expect(findChapterIndex(chapters, "0")).toBe(0);
    expect(findChapterIndex(chapters, "9")).toBe(-1);
    expect(findChapterIndex(chapters, "02")).toBe(-1);
  });
  it("handles blocked storage and malformed progress without breaking chapter reading", () => {
    localStorage.setItem("trstprep_study_progress", "null");
    expect(getStudyProgressMap(null)).toEqual({});
    localStorage.setItem("trstprep_study_progress", "[]");
    expect(getStudyProgressMap(null)).toEqual({});
    const get = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw Error("blocked");
      });
    const write = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw Error("blocked");
      });
    expect(readStudyStorage("chapter")).toBeNull();
    expect(() => writeStudyStorage("chapter", "20")).not.toThrow();
    expect(getStudyProgressMap(null)).toEqual({});
    get.mockRestore();
    write.mockRestore();
  });
});
