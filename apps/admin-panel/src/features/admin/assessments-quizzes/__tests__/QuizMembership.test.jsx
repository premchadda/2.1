import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import QuizzesManager from "../QuizzesManager.jsx";
const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("../../../../shared/lib/dataService", () => ({
  adminAPI: { apiClient: api },
}));
vi.mock("../../../../shared/hooks/useSubjects.js", () => ({
  useSubjects: () => ({ subjects: [], loading: false }),
}));
const quiz = {
  id: 7,
  version: 2,
  title: "Existing quiz",
  status: "active",
  is_active: true,
  question_ids: [51, 32],
  total_questions: 2,
};
const q = (id) => ({ id, questionText: `Question ${id}` });
function mockResponses(mode) {
  api.get.mockReset();
  api.put.mockReset().mockResolvedValue({ data: { success: true } });
  api.get.mockImplementation(async (url, config) => {
    if (url === "/admin/quizzes") return { data: { data: [quiz] } };
    if (url === "/admin/quizzes/7/membership") {
      if (mode === "failed") throw Error("offline");
      return { data: { data: { questionIds: [51, 32], version: 2 } } };
    }
    if (url === "/admin/questions" && config?.params?.ids)
      return { data: { data: mode === "partial" ? [q(32)] : [q(32), q(51)] } };
    return { data: { data: [] } };
  });
}
async function openQuiz() {
  render(<QuizzesManager />);
  fireEvent.click(await screen.findByTitle("Edit Quiz & Questions"));
  await screen.findByRole("button", { name: /2\. Questions/i });
}
describe("Quiz membership integrity", () => {
  it.each(["failed", "partial"])(
    "renames without a membership write after %s hydration",
    async (mode) => {
      mockResponses(mode);
      await openQuiz();
      fireEvent.click(screen.getByRole("button", { name: /2\. Questions/i }));
      expect(
        await screen.findByText(/full question list could not be loaded/i),
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: /pick questions from bank/i }),
      ).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /basic info/i }));
      fireEvent.change(
        screen.getByPlaceholderText("e.g. Reasoning Speed Drill"),
        {
          target: { value: "Renamed quiz" },
        },
      );
      fireEvent.click(screen.getByRole("button", { name: "Update Quiz" }));
      await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
      const [url, payload] = api.put.mock.calls[0];
      expect(url).toBe("/admin/quizzes/7");
      expect(payload).toMatchObject({
        title: "Renamed quiz",
        expectedVersion: 2,
      });
      expect(payload).not.toHaveProperty("questionIds");
      expect(payload).not.toHaveProperty("totalQuestions");
    },
  );
  it("writes only deliberate edits, preserving the remaining question order", async () => {
    mockResponses("full");
    await openQuiz();
    fireEvent.click(screen.getByRole("button", { name: /2\. Questions/i }));
    await screen.findByText("Question 51");
    expect(
      screen.getAllByText(/Question (51|32)/).map((e) => e.textContent),
    ).toEqual(["Question 51", "Question 32"]);
    fireEvent.click(screen.getAllByTitle("Remove from quiz")[1]);
    fireEvent.click(screen.getByRole("button", { name: "Update Quiz" }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith(
        "/admin/quizzes/7",
        expect.objectContaining({ questionIds: [51], expectedVersion: 2 }),
      ),
    );
  });
});
