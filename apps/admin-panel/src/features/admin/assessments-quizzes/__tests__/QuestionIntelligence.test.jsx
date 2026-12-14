import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import QuestionIntelligence from "../QuestionIntelligence.jsx";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../../shared/lib/dataService.js", () => ({
  apiClient: { get },
}));

function mount(initialPath) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[initialPath]}>
        <QuestionIntelligence />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("opens a deep link, separates evidence from practice, and follows a related question", async () => {
  get
    .mockResolvedValueOnce({
      data: {
        data: {
          questionId: 12,
          identityGraphStatus: "ready",
          classification: {
            subject: { title: "Reasoning" },
            topic: { title: "Analogy" },
          },
          families: [{ id: "family", title: "Analogy family" }],
          variants: [
            {
              id: "anchor",
              questionId: 12,
              relationshipType: "anchor",
              occurrenceId: "source-1",
            },
            {
              id: "same",
              questionId: 13,
              relationshipType: "content_match",
              questionExcerpt: "Paper variant",
              occurrenceId: "source-1",
              officialPaperId: "2022 Paper",
            },
            {
              id: "changed",
              questionId: 14,
              relationshipType: "numeric_variant_candidate",
              questionExcerpt: "Changed values",
            },
          ],
        },
      },
    })
    .mockResolvedValueOnce({
      data: {
        data: {
          questionId: 13,
          identityGraphStatus: "unavailable",
          classification: {},
        },
      },
    });
  mount("/admin/question-intelligence?questionId=12");
  expect(await screen.findByText("Reasoning / Analogy")).toBeTruthy();
  expect(screen.getByText(/not predictions/)).toBeTruthy();
  expect(screen.getByText("2022 Paper")).toBeTruthy();
  fireEvent.change(
    screen.getByRole("combobox", { name: "Relationship type" }),
    { target: { value: "numeric_variant_candidate" } },
  );
  expect(screen.queryByText("2022 Paper")).toBeNull();
  expect(screen.getByText("Changed values")).toBeTruthy();
  fireEvent.change(
    screen.getByRole("combobox", { name: "Relationship type" }),
    { target: { value: "all" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Explore question #13" }));
  expect(await screen.findByText(/family graph is unavailable/)).toBeTruthy();
  expect(get).toHaveBeenLastCalledWith("/admin/questions/13/relationships", {
    signal: expect.any(AbortSignal),
  });
});

it("blocks wildcard searches, limits real searches, and opens the selected result", async () => {
  get
    .mockClear()
    .mockResolvedValueOnce({
      data: { data: [{ id: 21, question_text: "Keyboard shortcut" }] },
    })
    .mockResolvedValueOnce({
      data: { data: { questionId: 21, identityGraphStatus: "ready" } },
    });
  mount("/admin/question-intelligence");
  const field = screen.getByLabelText("Question ID or search text");
  fireEvent.change(field, { target: { value: "%%%%" } });
  fireEvent.click(screen.getByRole("button", { name: "Find question" }));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "keyboard" } });
  fireEvent.click(screen.getByRole("button", { name: "Find question" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /Keyboard shortcut/ }),
  );
  expect(
    await screen.findByText("This question has no recorded family."),
  ).toBeTruthy();
  expect(get).toHaveBeenNthCalledWith(1, "/admin/questions", {
    signal: expect.any(AbortSignal),
    params: { search: "keyboard", limit: 12 },
  });
});
