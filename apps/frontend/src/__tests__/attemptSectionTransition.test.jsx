import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TestInterface, { findSectionDeadline, readSectionDeadlines } from "../pages/tests/TestInterface";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  put: vi.fn(),
  get: vi.fn(),
  refresh: vi.fn(),
  questions: vi.fn(),
  user: { id: 42, name: "Learner" },
}));
const question = {
  id: 101,
  questionText: "Fixture question one",
  type: "mcq",
  section: "General",
  options: ["Alpha", "Beta"],
};
vi.mock("../shared/lib/dataService", () => ({
  apiClient: { get: mocks.get, post: mocks.post, put: mocks.put },
  isCancel: () => false,
  dataService: { clearCacheForEndpoint: vi.fn() },
  getTestById: async () => ({
    id: 10,
    title: "Recovery fixture",
    duration: 60,
    totalQuestions: 1,
  }),
  getAttemptQuestions: (...args) => mocks.questions(...args),
  bookmarksAPI: {
    check: vi.fn(),
    getAll: vi.fn().mockResolvedValue({ data: [] }),
  },
}));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: mocks.user, refreshUser: mocks.refresh }),
}));
vi.mock("../shared/hooks/useAdaptiveDifficulty", () => ({
  useAdaptiveDifficulty: () => ({
    submitPerformance: vi.fn().mockResolvedValue(null),
  }),
}));
vi.mock("../shared/lib/telemetry", () => ({
  default: { start: vi.fn(), stop: vi.fn() },
}));

const key = "trstprep_answers_v2:42:200";
function ResultFixture() {
  const { state } = useLocation();
  return <div>Result for attempt {state?.attemptId}</div>;
}
const mount = (state) =>
  render(
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter
          initialEntries={[{ pathname: "/series/tests/10", state }]}
        >
          <Routes>
            <Route
              path="/:seriesSlug/tests/:testId"
              element={<TestInterface />}
            />
            <Route
              path="/:seriesSlug/tests/:testId/result"
              element={<ResultFixture />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
const prior = (updates = {}) => ({
  attemptId: 200,
  clientSeq: 12,
  savedAt: new Date().toISOString(),
  serverEndTime: new Date(Date.now() + 60_000).toISOString(),
  answers: [{ questionId: 101, questionIndex: 0, selectedOption: 1 }],
  markedForReview: [0],
  currentSection: "General",
  ...updates,
});

describe("Authoritative section navigation", () => {
  const second = { ...question, id: 102, questionText: "Second section fixture", section: "Reasoning", options: ["Gamma", "Delta"] };
  const makeDeadlines = (startSecond = false) => [
    { key: "s1", name: "General", startedAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 30000).toISOString() },
    { key: "s2", name: "Reasoning", startedAt: startSecond ? new Date().toISOString() : null },
  ];
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.put.mockReset();
    localStorage.clear();
    mocks.get.mockResolvedValue({ data: { data: {} } });
    mocks.questions.mockResolvedValue({ questions: [question, second], questionsPinned: true });
    mocks.post.mockResolvedValue({ data: { data: prior({ deadlines: makeDeadlines(), serverTime: new Date().toISOString() }) } });
  });

  it("uses seeded section clocks and waits for the matching transition acknowledgment", async () => {
    let settle;
    mocks.put.mockImplementation((_url, body) => new Promise((resolve) => {
      settle = () => resolve({ data: {
        success: true, clientSeq: body.clientSeq,
        transition: { sectionKey: "s2", deadlines: makeDeadlines(true), serverNow: new Date().toISOString() },
      } });
    }));
    mount();
    fireEvent.click(await screen.findByText("Alpha"));
    fireEvent.click(screen.getAllByRole("button", { name: /Reasoning/i })[0]);
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith(
      "/api/tests/10/autosave",
      expect.objectContaining({ currentSection: "s2", transitionSection: true, baseClientSeq: 12,
        answers: expect.arrayContaining([expect.objectContaining({ selectedOption: 0 })]),
      }),
    ));
    expect(screen.queryByText("Gamma")).not.toBeInTheDocument();
    expect(mocks.post.mock.calls.some(([url]) => url.includes("/sections/"))).toBe(false);
    await act(async () => settle());
    expect(await screen.findByText("Gamma")).toBeInTheDocument();
  });

  it("ignores a non-transition acknowledgment and preserves the pending answer", async () => {
    mocks.put.mockImplementation(async (_url, body) => ({ data: { success: true, clientSeq: body.clientSeq } }));
    mount();
    fireEvent.click(await screen.findByText("Alpha"));
    fireEvent.click(screen.getAllByRole("button", { name: /Reasoning/i })[0]);
    await waitFor(() => expect(mocks.put).toHaveBeenCalled());
    expect(screen.queryByText("Gamma")).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(key)).answers[0]).toBe(0);
  });

  it("maps canonical keys and projects a server deadline across clock skew", () => {
    const timing = readSectionDeadlines({ deadlines: [
      { key: "s1", name: "General", deadlineAt: "2026-12-23T12:01:00Z" },
    ] }, "2026-12-23T12:00:00Z", 1000);
    expect(findSectionDeadline(timing, "general").key).toBe("s1");
    expect(findSectionDeadline(timing, "s1").expiresLocallyAt).toBe(61000);
  });
});
