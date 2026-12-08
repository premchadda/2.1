import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, beforeEach, vi } from "vitest";
import { useProfileForm } from "../pages/dashboard/profile/useProfileForm.js";

const { updateProfile } = vi.hoisted(() => ({ updateProfile: vi.fn() }));
vi.mock("../shared/lib/dataService", () => ({ userAPI: { updateProfile } }));

describe("profile reservation preference", () => {
  beforeEach(() => {
    updateProfile.mockReset();
  });

  it("hydrates a fresh persisted selection and accepts an explicit blank from a refetch", () => {
    const { result } = renderHook(() => useProfileForm({}));
    act(() =>
      result.current.syncFromUser({ name: "Learner", category: " obc " }),
    );
    expect(result.current.editForm.category).toBe("OBC");
    act(() => result.current.syncFromUser({ name: "Learner", category: null }));
    expect(result.current.editForm.category).toBe("");
  });

  it("keeps an unset category out of unrelated edits, then saves and clears a deliberate UR choice", async () => {
    const setPersonalInfo = vi.fn();
    const refreshUser = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useProfileForm({ setPersonalInfo, refreshUser }),
    );
    act(() => result.current.syncFromUser({ name: "Learner" }));
    updateProfile.mockResolvedValueOnce({
      data: { success: true, data: { category: null } },
    });
    await act(async () => result.current.handleSaveProfile());
    expect(updateProfile.mock.calls[0][0]).not.toHaveProperty("category");
    expect(setPersonalInfo).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "" }),
    );

    act(() => result.current.handleEditChange("category", "UR"));
    updateProfile.mockResolvedValueOnce({
      data: { success: true, data: { category: "UR" } },
    });
    await act(async () => result.current.handleSaveProfile());
    expect(updateProfile.mock.calls[1][0]).toHaveProperty("category", "UR");
    expect(setPersonalInfo).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "UR" }),
    );

    act(() => result.current.handleEditChange("category", ""));
    updateProfile.mockResolvedValueOnce({
      data: { success: true, data: { category: null } },
    });
    await act(async () => result.current.handleSaveProfile());
    expect(updateProfile.mock.calls[2][0]).toHaveProperty("category", null);
    expect(setPersonalInfo).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "" }),
    );
    clearTimeout(result.current.editTimerRef.current);
  });
});
