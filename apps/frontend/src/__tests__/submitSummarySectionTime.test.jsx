import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import SubmitSummaryModal from "../pages/tests/components/SubmitSummaryModal";

describe("SubmitSummaryModal recorded section attribution", () => {
  it("renders 35s section and 36s answering time for a one-section test", () => {
    render(
      <SubmitSummaryModal
        isOpen
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        questions={Array.from({ length: 20 }, (_, i) => ({
          id: i + 1,
          section: "Computer Knowledge",
          options: ["A", "B"],
        }))}
        sections={["Computer Knowledge"]}
        answers={{ 0: 0, 1: 0, 2: 0 }}
        visitedQuestions={new Set([0, 1, 2, 3])}
        answeringTimeSeconds={36}
        sectionTimers={{ "Computer Knowledge": 35 }}
      />,
    );
    const dialog = screen.getByRole("dialog");
    const row = within(dialog)
      .getAllByText("Computer Knowledge")
      .find((el) => el.closest("tr"))
      .closest("tr");
    expect(within(row).getByText("00m 35s")).toBeInTheDocument();
    expect(within(dialog).getAllByText("00m 36s").length).toBeGreaterThan(0);
  });
});
