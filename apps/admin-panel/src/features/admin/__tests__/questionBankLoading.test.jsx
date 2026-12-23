import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import QuestionsManager from "../assessments-quizzes/QuestionsManager";

const { calls, fixtures } = vi.hoisted(() => {
  const rows = (n, kind) =>
    Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      name: `${kind} ${i + 1}`,
      description: `Bilingual catalog fixture for competitive exam: ${kind}`,
      childRelationships: [i + 1, i + 2],
      isActive: true,
    }));
  return {
    calls: [],
    fixtures: {
      "/admin/subjects": rows(61, "Subject"),
      "/admin/chapters": rows(430, "Chapter"),
      "/admin/topics": rows(1400, "Topic"),
      "/admin/passages": rows(100, "Passage"),
      "/admin/sections": rows(500, "Section"),
      "/admin/test-series": [{ id: 1, title: "SSC CGL" }],
      "/admin/tests": [{ id: 11, seriesId: 1, title: "Mock A" }],
      "/admin/questions": [
        {
          id: 27,
          testId: 11,
          questionText: "Fixture question",
          options: ["A", "B"],
        },
      ],
    },
  };
});
vi.mock("../../../shared/lib/dataService", () => {
  const get = async (endpoint) => {
    const data = { success: true, data: (await fixtures[endpoint]) || [] };
    calls.push({ endpoint, bytes: Buffer.byteLength(JSON.stringify(data)) });
    return { data };
  };
  const apiClient = { get };
  return {
    apiClient,
    adminAPI: {
      apiClient,
      getTestSeries: () => get("/admin/test-series"),
      getTests: () => get("/admin/tests"),
      getTestCategories: () => get("/admin/test-categories"),
    },
    questionsAPI: { getAll: () => get("/admin/questions") },
  };
});
vi.mock("../../../shared/hooks/useExamCategories", () => ({
  useExamCategories: () => ({
    categories: [],
    exams: [],
    examInfo: [],
    loading: false,
  }),
}));
vi.mock("../assessments-quizzes/components/QuestionDetailList", () => ({
  default: ({ onAddQuestion }) => (
    <button onClick={onAddQuestion}>Fixture open editor</button>
  ),
}));
vi.mock("../assessments-quizzes/components/QuestionForm", () => ({
  default: ({ isOpen, onClose, topics }) =>
    isOpen ? (
      <button onClick={onClose}>Fixture close editor ({topics.length})</button>
    ) : null,
}));

const paths = [
  "/admin/subjects",
  "/admin/chapters",
  "/admin/topics",
  "/admin/passages",
  "/admin/sections",
];
const taxonomy = () => calls.filter(({ endpoint }) => paths.includes(endpoint));
const measure = (records) => ({
  requests: records.length,
  jsonBytes: records.reduce((n, r) => n + r.bytes, 0),
});

describe("Question bank editor loading", () => {
  it("does not make question navigation wait for global statistics", async () => {
    const endpoint = "/admin/questions/stats";
    const baseline = process.env.ADMIN_STATS_BASELINE === "1";
    let finishStats;
    fixtures[endpoint] = new Promise((resolve) => {
      finishStats = resolve;
    });
    try {
      render(
        <MemoryRouter initialEntries={["/questions?seriesId=1&testId=11"]}>
          <QuestionsManager />
        </MemoryRouter>,
      );
      if (baseline) {
        await act(async () => {});
        expect(
          screen.queryByRole("button", { name: "Fixture open editor" }),
        ).not.toBeInTheDocument();
      } else {
        expect(
          await screen.findByRole(
            "button",
            { name: "Fixture open editor" },
            { timeout: 10000 },
          ),
        ).toBeInTheDocument();
      }
      await act(async () =>
        finishStats({ overview: { total_questions: 4321 } }),
      );
      expect(
        await screen.findByRole(
          "button",
          { name: "Fixture open editor" },
          { timeout: 10000 },
        ),
      ).toBeInTheDocument();
      expect(await screen.findAllByText("4,321")).not.toHaveLength(0);
    } finally {
      delete fixtures[endpoint];
    }
  }, 20000);

  it("loads no editor taxonomy when browsing a test, then loads each dependency once when editing", async () => {
    calls.length = 0;
    render(
      <MemoryRouter initialEntries={["/questions?seriesId=1&testId=11"]}>
        <QuestionsManager />
      </MemoryRouter>,
    );
    const openEditor = await screen.findByRole(
      "button",
      {
        name: "Fixture open editor",
      },
      { timeout: 10000 },
    );
    await waitFor(() =>
      expect(
        calls.some(({ endpoint }) => endpoint === "/admin/questions"),
      ).toBe(true),
    );
    const browse = measure(calls);
    const browseTaxonomy = measure(taxonomy());
    const baseline = process.env.ADMIN_BENCH_BASELINE === "1";
    console.info(
      JSON.stringify({
        variant: baseline ? "before" : "after",
        browse,
        browseTaxonomy,
      }),
    );
    expect(browseTaxonomy.requests).toBe(baseline ? 5 : 0);

    fireEvent.click(openEditor);
    const close = await screen.findByRole("button", {
      name: "Fixture close editor (1400)",
    });
    expect(
      taxonomy()
        .map(({ endpoint }) => endpoint)
        .sort(),
    ).toEqual([...paths].sort());
    fireEvent.click(close);
    fireEvent.click(openEditor);
    expect(
      await screen.findByRole("button", {
        name: "Fixture close editor (1400)",
      }),
    ).toBeInTheDocument();
    expect(taxonomy()).toHaveLength(5);
  }, 20000);
});
