import { beforeEach, describe, expect, it } from "vitest";
import {
  getAccountId,
  getAccountStorageKey,
} from "../shared/lib/accountStorage";

describe("account-scoped browser storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("uses separate keys for personal state", () => {
    const userA = { id: 101 };
    const userB = { id: 202 };

    localStorage.setItem(
      getAccountStorageKey("video_progress_test", userA),
      "A",
    );
    localStorage.setItem(
      getAccountStorageKey("video_progress_test", userB),
      "B",
    );

    expect(
      localStorage.getItem(getAccountStorageKey("video_progress_test", userA)),
    ).toBe("A");
    expect(
      localStorage.getItem(getAccountStorageKey("video_progress_test", userB)),
    ).toBe("B");
  });

  it("does not migrate guest data into an account", () => {
    localStorage.setItem("trstprep_study_progress", "guest");
    expect(getAccountId({ id: 303 })).toBe(303);
    expect(
      localStorage.getItem(
        getAccountStorageKey("trstprep_study_progress", { id: 303 }),
      ),
    ).toBeNull();
  });
});
