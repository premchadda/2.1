import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ user: { id: "A" } }));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: auth.user }),
}));

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("../shared/lib/dataService", () => ({ apiClient: api }));

import QuestionNotes from "../shared/components/QuestionNotes";
import { getAccountStorageKey } from "../shared/lib/accountStorage";

describe("account-switch isolation for personal notes", () => {
  beforeEach(() => {
    localStorage.clear();
    auth.user = { id: "A" };
    api.get.mockReset();
    api.post.mockReset();
    api.put.mockReset();
    api.delete.mockReset();
  });

  it("ignores an in-flight notes response from the previous account", async () => {
    let resolveA;
    let resolveB;
    api.get
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveA = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveB = resolve;
        }),
      );

    const aKey = getAccountStorageKey("trstprep_question_notes_default_q1", {
      id: "A",
    });
    localStorage.setItem(
      aKey,
      JSON.stringify([{ id: "a1", text: "Account A secret", createdAt: 1 }]),
    );

    const view = render(
      <QuestionNotes
        isOpen
        questionId="q1"
        contextId="default"
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("Account A secret")).toBeTruthy();

    // Account switches while the request made for A is still in flight.
    auth.user = { id: "B" };
    view.rerender(
      <QuestionNotes
        isOpen
        questionId="q1"
        contextId="default"
        onClose={() => {}}
      />,
    );

    await act(async () => {
      resolveA({
        data: {
          success: true,
          data: [{ id: 1, noteText: "Account A secret" }],
        },
      });
    });

    expect(screen.queryByText("Account A secret")).toBeNull();
    const bKey = getAccountStorageKey("trstprep_question_notes_default_q1", {
      id: "B",
    });
    expect(localStorage.getItem(bKey)).toBeNull();
    // A's own data is preserved under A's key.
    expect(localStorage.getItem(aKey)).toContain("Account A secret");

    // The request actually issued for B still populates B normally.
    await act(async () => {
      resolveB({
        data: { success: true, data: [{ id: 2, noteText: "Account B note" }] },
      });
    });
    expect(screen.getByText("Account B note")).toBeTruthy();
    expect(localStorage.getItem(bKey)).toContain("Account B note");
  });
});
