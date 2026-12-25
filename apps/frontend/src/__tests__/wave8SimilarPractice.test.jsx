import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import PracticeLab from "../pages/tests/PracticeLab";
import TestMobileSolutionsCard from "../pages/tests/components/TestMobileSolutionsCard";
import {
  similarPracticeHref,
  parseSimilarPractice,
} from "../shared/utils/similarPractice";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const { start, tree, roots } = vi.hoisted(() => ({
  start: vi.fn(),
  tree: vi.fn(async () => ({ subjects: [] })),
  roots: vi.fn(async () => ({ data: { data: [] } })),
}));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: 42 } }),
}));
vi.mock("@trstprep/shared-hooks", async (actual) => ({
  ...(await actual()),
  useProPass: () => ({ hasProPass: false }),
}));
vi.mock("../shared/lib/apiClient", async (actual) => ({
  ...(await actual()),
  apiClient: { get: roots },
  getErrorDetails: (err) => err.details,
  getErrorMessage: (err) => err.message,
}));
vi.mock("../shared/lib/practiceAPI", () => ({
  practiceAPI: {
    startSession: start,
    getTree: tree,
    getSubjects: vi.fn(async () => []),
    getActiveSession: vi.fn(async () => null),
  },
}));
vi.mock("../pages/tests/components/PracticeWorkspace", () => ({
  default: ({ session }) => <p data-testid="related-session">{session.id}</p>,
}));
vi.mock("../pages/tests/components/PracticeSessionCanvas", () => ({
  default: () => null,
}));
vi.mock("../pages/tests/components/SpeedDrillCatalog", () => ({
  default: () => null,
}));
vi.mock("../shared/components/MathRenderer", () => ({
  default: ({ text }) => <span>{text}</span>,
}));

function CurrentPath() {
  const l = useLocation();
  return (
    <p data-testid="path">
      {l.pathname}
      {l.search}
    </p>
  );
}
const mount = (path) =>
  render(
    <StrictMode>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <HelmetProvider>
          <MemoryRouter initialEntries={[path]} future={ROUTER_FUTURE_FLAGS}>
            <Routes>
              <Route
                path="/practice/:subpage?"
                element={
                  <>
                    <PracticeLab />
                    <CurrentPath />
                  </>
                }
              />
            </Routes>
          </MemoryRouter>
        </HelmetProvider>
      </QueryClientProvider>
    </StrictMode>,
  );

describe("verified similar practice links", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });
  it("links exact source attempt from reachable mobile result solution, never the displayed index", async () => {
    const q = {
      id: "qst_public",
      _id: 101,
      originalIndex: 5,
      text: "Fixture question",
      section: "Math",
      options: ["A", "B"],
      userAnswer: 1,
      correctAnswer: 0,
    };
    render(
      <MemoryRouter future={ROUTER_FUTURE_FLAGS}>
        <TestMobileSolutionsCard
          questions={[q]}
          sourceAttemptId="att_11111111-1111-4111-8111-111111111111"
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Fixture question/ }));
    expect(
      await screen.findByRole("link", { name: /Practice Similar Questions/ }),
    ).toHaveAttribute(
      "href",
      "/practice?mode=similar&questionId=101&sourceAttemptId=att_11111111-1111-4111-8111-111111111111",
    );
    expect(
      similarPracticeHref(
        { originalIndex: 5 },
        "att_11111111-1111-4111-8111-111111111111",
      ),
    ).toBeNull();
    expect(similarPracticeHref(q, null)).toBeNull();
    expect(
      parseSimilarPractice(
        new URLSearchParams("mode=similar&questionId=101&questionId=102"),
      ),
    ).toMatchObject({ error: expect.any(String) });
  });
  it("starts exactly one related-only request in StrictMode, then replaces the deep link with the actual session", async () => {
    start.mockResolvedValueOnce({
      id: "related-1",
      totalQuestions: 2,
      questions: [1010, 1011],
      currentIndex: 0,
    });
    mount(
      "/practice?mode=similar&questionId=101&sourceAttemptId=att_11111111-1111-4111-8111-111111111111",
    );
    expect(await screen.findByTestId("related-session")).toHaveTextContent(
      "related-1",
    );
    expect(screen.getByTestId("path")).toHaveTextContent("/practice/session");
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith({
      mode: "similar",
      questionId: "101",
      sourceAttemptId: "att_11111111-1111-4111-8111-111111111111",
      targetCount: 20,
      difficulty: "mixed",
    });
  });
  it("shows no eligible related questions and retries only on an explicit action", async () => {
    start
      .mockRejectedValueOnce(
        Object.assign(new Error("No matches"), {
          details: { code: "NO_RELATED_PRACTICE_QUESTIONS" },
        }),
      )
      .mockResolvedValueOnce({
        id: "related-2",
        totalQuestions: 1,
        questions: [102],
        currentIndex: 0,
      });
    mount(
      "/practice?mode=custom&questionId=101&sourceAttemptId=att_11111111-1111-4111-8111-111111111111",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No eligible related practice questions",
    );
    expect(start).toHaveBeenCalledTimes(1);
    expect(tree).not.toHaveBeenCalled();
    expect(roots).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("related-session")).toHaveTextContent(
      "related-2",
    );
    expect(start).toHaveBeenCalledTimes(2);
  });
  it("rejects invalid explicit source without any practice POST", async () => {
    mount("/practice?mode=similar&questionId=abc");
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid");
    expect(start).not.toHaveBeenCalled();
  });
});
