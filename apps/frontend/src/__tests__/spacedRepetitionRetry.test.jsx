import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import toast from "react-hot-toast";
import { expect, it, vi } from "vitest";
import SpacedRepetition from "../pages/study/SpacedRepetition";
import { aiAPI } from "../shared/lib/dataService";

vi.mock("../shared/components", () => ({
  AnimatedHero: ({ children }) => children,
}));
vi.mock("../shared/components/MathRenderer", () => ({
  default: ({ text }) => <span>{text}</span>,
}));
vi.mock("../shared/lib/dataService", () => ({
  aiAPI: {
    getDueRevisions: vi.fn(async () => [
      { id: 1, question_id: 42, question_text: "First revision card" },
      { id: 2, question_id: 43, question_text: "Second revision card" },
    ]),
    getRevisionStats: vi.fn(async () => null),
    completeRevision: vi.fn(),
  },
}));
vi.mock("react-hot-toast", () => ({
  default: { error: vi.fn(), success: vi.fn() },
}));

it("keeps the card retryable after a failed save and prevents duplicate grades", async () => {
  let rejectGrade;
  const firstGrade = new Promise((_resolve, reject) => {
    rejectGrade = reject;
  });
  aiAPI.completeRevision
    .mockReturnValueOnce(firstGrade)
    .mockResolvedValueOnce({});

  render(
    <HelmetProvider>
      <MemoryRouter>
        <SpacedRepetition />
      </MemoryRouter>
    </HelmetProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /reveal answer/i }),
  );
  const known = screen.getByRole("button", { name: /know it/i });
  const review = screen.getByRole("button", { name: /needs review/i });

  fireEvent.click(known);
  expect(known).toBeDisabled();
  expect(review).toBeDisabled();
  fireEvent.keyDown(window, { key: "1" });
  expect(aiAPI.completeRevision).toHaveBeenCalledTimes(1);
  expect(aiAPI.completeRevision).toHaveBeenCalledWith(42, true);

  await act(async () => rejectGrade(new Error("Unable to save")));
  expect(toast.error).toHaveBeenCalledWith("Failed to record response");
  await waitFor(() => expect(review).toBeEnabled());

  fireEvent.click(review);
  expect(aiAPI.completeRevision).toHaveBeenLastCalledWith(42, false);
  expect(await screen.findByText("Second revision card")).toBeInTheDocument();
  expect(aiAPI.completeRevision).toHaveBeenCalledTimes(2);
});
