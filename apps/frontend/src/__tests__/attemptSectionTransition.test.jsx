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

  const saveAck = (body) => ({
    data: { success: true, clientSeq: body.clientSeq },
  });
  const transitionAck = (body) => ({
    data: {
      ...saveAck(body).data,
      transition: {
        sectionKey: "s2",
        deadlines: makeDeadlines(true),
        serverNow: new Date().toISOString(),
      },
    },
  });
  const expectedEdit = {
    answers: expect.arrayContaining([
      expect.objectContaining({ selectedOption: 0 }),
    ]),
  };

  it("uses seeded section clocks and waits for the matching transition acknowledgment", async () => {
    let settle;
    mocks.put.mockImplementation((_url, body) => {
      // A real autosave responds even if the 1.2s edit timer fired before
      // navigation on a busy runner. Defer only the section transition.
      if (!body.transitionSection) return Promise.resolve(saveAck(body));
      return new Promise((resolve) => {
        settle = () => resolve(transitionAck(body));
      });
    });
    mount();
    fireEvent.click(await screen.findByText("Alpha"));
    fireEvent.click(screen.getAllByRole("button", { name: /Reasoning/i })[0]);
    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/autosave",
        expect.objectContaining({
          currentSection: "s2",
          transitionSection: true,
          ...expectedEdit,
        }),
      ),
    );
    // Verify the exact acknowledged revision chain, including any ordinary
    // autosave that happened before the transition.
    let revision = 12;
    for (const [url, body] of mocks.put.mock.calls) {
      expect(url).toBe("/api/tests/10/autosave");
      expect(body.baseClientSeq).toBe(revision);
      expect(body.clientSeq).toBeGreaterThan(revision);
      if (body.transitionSection) break;
      expect(body.currentSection).toBe("General");
      expect(body).toEqual(expect.objectContaining(expectedEdit));
      revision = body.clientSeq;
    }
    expect(screen.queryByText("Gamma")).not.toBeInTheDocument();
    expect(
      mocks.post.mock.calls.some(([url]) => url.includes("/sections/")),
    ).toBe(false);
    await act(async () => settle());
    expect(await screen.findByText("Gamma")).toBeInTheDocument();
  });

  it("queues section navigation behind an in-flight ordinary save using its acknowledged revision", async () => {
    let settleSave;
    let settleTransition;
    mocks.put.mockImplementation(
      (_url, body) =>
        new Promise((resolve) => {
          if (body.transitionSection) {
            settleTransition = () => resolve(transitionAck(body));
          } else {
            settleSave = () => resolve(saveAck(body));
          }
        }),
    );
    mount();
    fireEvent.click(await screen.findByText("Alpha"));
    // Reconnect explicitly flushes the pending answer. This deterministically
    // exercises the same in-flight ordering as an expired debounce timer.
    await act(async () => window.dispatchEvent(new Event("online")));
    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/autosave",
        expect.objectContaining({
          currentSection: "General",
          baseClientSeq: 12,
          clientSeq: 13,
          ...expectedEdit,
        }),
      ),
    );
    await act(async () =>
      fireEvent.click(screen.getAllByRole("button", { name: /Reasoning/i })[0]),
    );
    expect(
      mocks.put.mock.calls.some(([, body]) => body.transitionSection),
    ).toBe(false);
    expect(screen.queryByText("Gamma")).not.toBeInTheDocument();

    await act(async () => settleSave());
    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/autosave",
        expect.objectContaining({
          currentSection: "s2",
          transitionSection: true,
          baseClientSeq: 13,
          clientSeq: 14,
          ...expectedEdit,
        }),
      ),
    );
    expect(screen.queryByText("Gamma")).not.toBeInTheDocument();
    expect(
      mocks.post.mock.calls.some(([url]) => url.includes("/sections/")),
    ).toBe(false);
    await act(async () => settleTransition());
    expect(await screen.findByText("Gamma")).toBeInTheDocument();
  });

  it("ignores a non-transition acknowledgment and preserves the pending answer", async () => {
    // No prior ordinary save has been acknowledged in this case. If the
    // debounce fires first, simulate an unconfirmed save (e.g. a transient
    // unsuccessful response) instead of accidentally clearing the journal.
    mocks.put.mockImplementation(async (_url, body) =>
      body.transitionSection ? saveAck(body) : { data: { success: false } },
    );
    mount();
    fireEvent.click(await screen.findByText("Alpha"));
    fireEvent.click(screen.getAllByRole("button", { name: /Reasoning/i })[0]);
    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/autosave",
        expect.objectContaining({
          currentSection: "s2",
          transitionSection: true,
          baseClientSeq: 12,
          ...expectedEdit,
        }),
      ),
    );
    expect(screen.queryByText("Gamma")).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(key)).answers[0]).toBe(0);
  });

  it("resynchronizes authoritative section deadlines before resuming after a pause", async () => {
    const initial = prior({ deadlines: makeDeadlines(), serverTime: new Date().toISOString() });
    mocks.post.mockImplementation(async (url) => {
      if (url === "/api/attempt/pause" || url === "/api/attempt/resume") {
        return { data: { data: { remainingTime: 55, questionAttempts: [] } } };
      }
      return { data: { data: initial } };
    });
    let settleTiming;
    mocks.get.mockImplementation((url) => {
      if (url === "/api/tests/10/attempts/200/deadlines") {
        return new Promise((resolve) => { settleTiming = resolve; });
      }
      return Promise.resolve({ data: { data: {} } });
    });
    mount();
    await screen.findByText("Alpha");
    fireEvent.click(screen.getByRole("button", { name: "Pause Test" }));
    expect(await screen.findByRole("dialog", { name: "Test Paused" })).toBeVisible();
    fireEvent.click(screen.getByRole("dialog", { name: "Test Paused" }).querySelector("button"));
    await waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith("/api/tests/10/attempts/200/deadlines"),
    );
    expect(screen.getByRole("dialog", { name: "Test Paused" })).toBeVisible();
    await act(async () => settleTiming({ data: { data: {
      deadlines: makeDeadlines(), serverNow: new Date().toISOString(),
    } } }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Test Paused" })).not.toBeInTheDocument(),
    );
  });

  it("maps canonical keys and projects a server deadline across clock skew", () => {
    const timing = readSectionDeadlines({ deadlines: [
      { key: "s1", name: "General", deadlineAt: "2026-12-23T12:01:00Z" },
    ] }, "2026-12-23T12:00:00Z", 1000);
    expect(findSectionDeadline(timing, "general").key).toBe("s1");
    expect(findSectionDeadline(timing, "s1").expiresLocallyAt).toBe(61000);
  });
});
