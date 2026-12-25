import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import TestSolutionsList from "../pages/tests/components/TestSolutionsList";

const { get, approaches } = vi.hoisted(() => ({
  get: vi.fn(),
  approaches: vi.fn(),
}));
vi.mock("../shared/lib/apiClient", () => ({ apiClient: { get } }));
vi.mock("../shared/lib/practiceAPI", () => ({
  practiceAPI: { getApproaches: approaches },
}));

describe("verified study links and approaches use the pinned numeric lookup ID", () => {
  it("uses separate retryable requests, exact study target and informational-only unresolved references", async () => {
    const q = {
      id: "q_public",
      _id: 101,
      text: "Fixture question",
      section: "Math",
      options: ["Alpha", "Beta"],
      correctAnswer: 0,
      userAnswer: 0,
    };
    const navigate = vi.fn();
    approaches
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValueOnce([
        { id: 1, title: "Alternate calculation", content: "Compute once" },
      ]);
    get.mockRejectedValueOnce(new Error("temporary")).mockResolvedValueOnce({
      data: {
        success: true,
        data: [
          {
            id: 1,
            link_type: "book",
            study_material_id: 44,
            study_target_id: "stm_exact",
            label: "Canonical book",
          },
          {
            id: 2,
            link_type: "note_block",
            kb_block_uid: "block-1",
            label: "Published note locator",
          },
          {
            id: 3,
            link_type: "external_ref",
            study_material_id: 45,
            study_target_id: "stm_should_not_route",
            label: "External reference",
          },
          {
            id: 4,
            link_type: "pdf_page",
            study_material_id: 46,
            label: "Legacy numerical material",
          },
          {
            id: 5,
            link_type: "video",
            video_id: 99,
            video_timestamp_sec: 62,
            label: "Relevant video",
          },
        ],
      },
    });
    render(
      <TestSolutionsList
        questions={[q]}
        filteredQuestions={[q]}
        expandedSolutions={{ q_public: true }}
        resultSections={["Math"]}
        isCorrectQuestion={() => true}
        isSkippedQuestion={() => false}
        normalizeResultOption={(v) => v}
        navigate={navigate}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /View Multi-Way Solutions/ }),
    );
    expect(
      await screen.findByRole("button", {
        name: "Retry alternative approaches",
      }),
    ).toBeInTheDocument();
    expect(approaches).toHaveBeenCalledWith(101);
    expect(get).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry alternative approaches" }),
    );
    expect(
      await screen.findByText("Alternate calculation"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Study Links" }));
    expect(
      await screen.findByRole("button", { name: "Retry Study Links" }),
    ).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/api/kb/questions/101/study-links");
    fireEvent.click(screen.getByRole("button", { name: "Retry Study Links" }));
    expect(await screen.findByText("Canonical book")).toBeInTheDocument();
    expect(screen.getByText("Published note locator")).toBeInTheDocument();
    expect(screen.getByText("Legacy numerical material")).toBeInTheDocument();
    const open = screen.getAllByRole("button", { name: "Open", exact: true });
    expect(open).toHaveLength(2);
    fireEvent.click(open[0]);
    fireEvent.click(open[1]);
    expect(navigate.mock.calls).toEqual([
      ["/study/stm_exact"],
      ["/videos/99?t=62"],
    ]);
    expect(approaches).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(2);
  });
});
