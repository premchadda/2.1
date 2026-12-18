import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import QuestionIntelligence from "../QuestionIntelligence.jsx";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../../shared/lib/dataService.js", () => ({
  apiClient: { get },
}));

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function mount(initialPath) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[initialPath]}>
        <LocationProbe />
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

it("accepts prefixed public UUIDs and renders all returned families", async () => {
  const publicId = "qst_550e8400-e29b-41d4-a716-446655440000";
  get.mockReset().mockResolvedValueOnce({
    data: {
      data: {
        questionId: publicId,
        identityGraphStatus: "ready",
        classification: {},
        families: [
          { id: "fam-1", title: "Primary analogy family" },
          { id: "fam-2", title: "Secondary verbal family" },
        ],
        variants: [],
      },
    },
  });
  mount(`/admin/question-intelligence?questionId=${publicId}`);
  expect(
    await screen.findByRole("heading", { name: `Question #${publicId}` }),
  ).toBeTruthy();
  expect(screen.getByText("Question families (2)")).toBeTruthy();
  expect(screen.getByText("Primary analogy family")).toBeTruthy();
  expect(screen.getByText("Secondary verbal family")).toBeTruthy();
  expect(get).toHaveBeenCalledWith(
    `/admin/questions/${encodeURIComponent(publicId)}/relationships`,
    { signal: expect.any(AbortSignal) },
  );
});

it("persists search terms in URL params and decodes HTML entities safely", async () => {
  get
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        data: [
          {
            id: 42,
            question_text:
              "<p>Ratio &amp; proportion &#39;test&#39;&nbsp;&quot;A &lt; B &gt; C&quot; &#x2014; &#65;</p>",
          },
        ],
      },
    })
    .mockResolvedValueOnce({
      data: {
        data: [
          {
            id: 43,
            question_text:
              "<b>Second</b> &lt;script&gt;alert(1)&lt;/script&gt;",
          },
        ],
      },
    });
  mount("/admin/question-intelligence?search=ratio");
  expect(
    await screen.findByRole("button", {
      name: /Ratio & proportion 'test' "A < B > C" — A/,
    }),
  ).toBeTruthy();
  expect(screen.getByTestId("location").textContent).toBe("?search=ratio");
  expect(screen.getByLabelText("Question ID or search text")).toHaveValue(
    "ratio",
  );

  fireEvent.change(screen.getByLabelText("Question ID or search text"), {
    target: { value: "second" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Find question" }));
  expect(
    await screen.findByRole("button", {
      name: /Second <script>alert\(1\)<\/script>/,
    }),
  ).toBeTruthy();
  expect(screen.getByTestId("location").textContent).toBe("?search=second");
});
