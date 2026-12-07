import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import CatalogQuiz from "../CatalogQuiz";
import { apiClient } from "../../../shared/lib/dataService";

vi.mock("../../../shared/lib/dataService", () => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("../../../shared/components/MathRenderer", () => ({
  default: ({ content }) => <span>{content}</span>,
}));

it("starts and submits a catalog quiz using its own saved attempt", async () => {
  const question = {
    id: 81,
    questionText: "What is 2 + 3?",
    type: "mcq",
    options: ["4", "5"],
  };
  apiClient.get.mockResolvedValue({
    data: {
      data: { title: "Arithmetic", duration: 10, questions: [question] },
    },
  });
  apiClient.post
    .mockResolvedValueOnce({
      data: {
        data: {
          attemptId: "attempt-id",
          deadlineAt: new Date(Date.now() + 60_000).toISOString(),
          questions: [question],
        },
      },
    })
    .mockResolvedValueOnce({
      data: {
        data: { score: 2, totalMarks: 2, correct: 1, wrong: 0, unattempted: 0 },
      },
    });

  render(
    <MemoryRouter initialEntries={["/catalog-quiz/arithmetic"]}>
      <Routes>
        <Route path="/catalog-quiz/:quizId" element={<CatalogQuiz />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Start Quiz" }));
  fireEvent.click(await screen.findByRole("radio", { name: "5" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));
  expect(await screen.findByText("Score 2 / 2")).toBeInTheDocument();
  expect(apiClient.post.mock.calls).toEqual([
    ["/api/tests/quizzes/arithmetic/attempts"],
    ["/api/tests/quizzes/attempts/attempt-id/submit", { answers: [1] }],
  ]);
});
