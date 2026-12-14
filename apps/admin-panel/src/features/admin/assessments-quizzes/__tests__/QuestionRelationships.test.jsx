import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import QuestionRelationships from "../components/QuestionRelationships";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../../shared/lib/dataService.js", () => ({
  apiClient: { get },
}));

it("loads origin, uses and revision history only when opened", async () => {
  get.mockResolvedValueOnce({
    data: {
      data: {
        occurrence: { officialPaperId: "official-paper" },
        classification: { subject: { id: 1, title: "Arithmetic" } },
        placements: [
          {
            testId: 2,
            testTitle: "Mock test",
            sectionId: 3,
            questionNumber: 7,
            marks: 2,
            status: "active",
            source: "junction",
            isDeliverable: true,
          },
        ],
        assets: [{ id: 4, mimeType: "image/png", version: 3 }],
        revisions: [{ id: 5, versionNumber: 2, isCurrent: true }],
        deliveryRevisions: [
          { questionRevisionId: "question-r2", answerKeyRevisionId: "key-r1" },
        ],
        families: [{ id: 6, title: "Percent arithmetic" }],
        variants: [
          {
            id: 8,
            familyId: 6,
            questionId: 9,
            occurrenceId: "paper-origin",
            officialRevision: "2026-corrected",
          },
        ],
      },
    },
  });
  render(
    <MemoryRouter>
      <QuestionRelationships questionId="q-01" />
    </MemoryRouter>,
  );
  expect(get).not.toHaveBeenCalled();
  expect(
    screen.getByRole("link", { name: "Open in Question Intelligence" }),
  ).toHaveAttribute("href", "/admin/question-intelligence?questionId=q-01");
  fireEvent.click(
    screen.getByRole("button", { name: "Question relationships" }),
  );
  expect(await screen.findByText("official-paper")).toBeTruthy();
  expect(get).toHaveBeenCalledWith("/admin/questions/q-01/relationships", {
    signal: expect.any(AbortSignal),
  });
  expect(screen.getByText("Arithmetic")).toBeTruthy();
  expect(screen.getByText("Mock test")).toBeTruthy();
  expect(screen.getByText(/image\/png 4/)).toBeTruthy();
  expect(screen.getByText("Version 2 · current")).toBeTruthy();
  expect(screen.getByText(/Answer key key-r1/)).toBeTruthy();
  expect(screen.getByText("Percent arithmetic")).toBeTruthy();
  expect(screen.getByText("Variant question 9")).toBeTruthy();
  expect(screen.getByText("2026-corrected")).toBeTruthy();
});

it.each([
  ["unavailable", "Question families could not be loaded."],
  ["not_configured", "Question family data is not configured"],
])(
  "distinguishes %s graphs from absent family records",
  async (status, message) => {
    get.mockResolvedValueOnce({
      data: {
        data: {
          classification: { subject: { id: 1, title: "Arithmetic" } },
          placements: [],
          assets: [],
          revisions: [],
          identityGraphStatus: status,
          families: [],
          variants: [],
        },
      },
    });
    render(
      <MemoryRouter>
        <QuestionRelationships questionId="q-01" />
      </MemoryRouter>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Question relationships" }),
    );
    expect(await screen.findByText(new RegExp(message))).toBeTruthy();
    expect(screen.getByText("Arithmetic")).toBeTruthy();
    expect(screen.queryByText("No question family recorded.")).toBeNull();
  },
);
