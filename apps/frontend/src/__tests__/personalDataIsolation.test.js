import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getStudyProgressMap,
  saveStudyProgress,
  recordChapterVisit,
} from "../pages/study/studyMaterialUtils";
import videoTelemetry from "../shared/lib/telemetry/videoTelemetry";
import { getAccountStorageKey } from "../shared/lib/accountStorage";

describe("personal study state is account-scoped", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(navigator, "sendBeacon", {
      configurable: true,
      value: vi.fn(() => true),
    });
  });

  it("keeps study progress separate per account and never migrates guest data", () => {
    localStorage.setItem(
      "trstprep_study_progress",
      JSON.stringify({ guest: true }),
    );

    saveStudyProgress("subject-1", { lastChapterId: "chapter-a" }, "A");
    saveStudyProgress("subject-1", { lastChapterId: "chapter-b" }, "B");

    expect(getStudyProgressMap("A")["subject-1"].lastChapterId).toBe(
      "chapter-a",
    );
    expect(getStudyProgressMap("B")["subject-1"].lastChapterId).toBe(
      "chapter-b",
    );
    expect(getStudyProgressMap("C")).toEqual({});

    recordChapterVisit("subject-1", "chapter-c", { isCompleted: true }, "A");
    expect(getStudyProgressMap("A")["subject-1"].completedChapters).toContain(
      "chapter-c",
    );
    expect(
      getStudyProgressMap("B")["subject-1"].completedChapters,
    ).toBeUndefined();
  });

  it("writes video progress and the progress map under the active account only", () => {
    videoTelemetry.startSession({ videoId: "v1", duration: 100, userId: "A" });
    videoTelemetry.currentSession.currentSecond = 50;
    videoTelemetry.persistLocalProgress();
    videoTelemetry.endSession();

    const aKey = getAccountStorageKey("video_progress_v1", { id: "A" });
    const bKey = getAccountStorageKey("video_progress_v1", { id: "B" });
    expect(JSON.parse(localStorage.getItem(aKey)).lastTimestamp).toBe(50);
    expect(localStorage.getItem(bKey)).toBeNull();

    videoTelemetry.startSession({ videoId: "v1", duration: 100, userId: "B" });
    videoTelemetry.currentSession.currentSecond = 10;
    videoTelemetry.persistLocalProgress();
    videoTelemetry.endSession();

    expect(JSON.parse(localStorage.getItem(bKey)).lastTimestamp).toBe(10);
    expect(JSON.parse(localStorage.getItem(aKey)).lastTimestamp).toBe(50);
  });
});
