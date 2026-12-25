import { describe, it, expect, vi } from "vitest";
import {
  clearCache,
  getStudyMaterials,
  studyAPI,
} from "../shared/lib/dataService.js";

describe("data service cache session generation", () => {
  it("keeps Pro and free study responses separated even for the same account", async () => {
    clearCache();
    const getAll = vi
      .spyOn(studyAPI, "getAll")
      .mockResolvedValueOnce({
        data: { data: [{ id: 1, url: "private-pro" }] },
      })
      .mockResolvedValueOnce({ data: { data: [{ id: 1, url: null }] } });
    expect(await getStudyMaterials({ viewerScope: "user-1-pro" })).toEqual([
      { id: 1, url: "private-pro" },
    ]);
    expect(await getStudyMaterials({ viewerScope: "user-1-free" })).toEqual([
      { id: 1, url: null },
    ]);
    expect(getAll).toHaveBeenCalledTimes(2);
    expect(getAll).toHaveBeenLastCalledWith({ dedup: false });
    clearCache();
    getAll.mockRestore();
  });

  it("rejects a pre-reset result and never joins or deletes the next session flight", async () => {
    clearCache();
    let resolveOld;
    let resolveNew;
    const getAll = vi
      .spyOn(studyAPI, "getAll")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveNew = resolve;
          }),
      );
    const old = getStudyMaterials();
    const oldCheck = expect(old).rejects.toMatchObject({ name: "AbortError" });
    clearCache();
    const newFlight = getStudyMaterials();
    resolveOld({ data: { data: [{ title: "private old account" }] } });
    await oldCheck;
    const joined = getStudyMaterials();
    expect(getAll).toHaveBeenCalledTimes(2);
    resolveNew({ data: { data: [{ title: "new account" }] } });
    expect(await newFlight).toEqual([{ title: "new account" }]);
    expect(await joined).toEqual([{ title: "new account" }]);
    expect(await getStudyMaterials()).toEqual([{ title: "new account" }]);
    expect(getAll).toHaveBeenCalledTimes(2);
    clearCache();
    getAll.mockRestore();
  });
});
