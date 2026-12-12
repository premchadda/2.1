import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TestInterface from "../pages/tests/TestInterface";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  put: vi.fn(),
  get: vi.fn(),
  refresh: vi.fn(),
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
  getAttemptQuestions: async () => ({
    questions: [question],
    questionsPinned: true,
  }),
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
const setLocal = (body) =>
  localStorage.setItem(
    key,
    JSON.stringify({ attemptId: 200, savedAt: Date.now(), ...body }),
  );

describe("Standard attempt recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user = { id: 42, name: "Learner" };
    mocks.get.mockResolvedValue({ data: { data: {} } });
    mocks.post.mockResolvedValue({ data: { data: prior() } });
    mocks.put.mockImplementation(async (_url, payload) => ({
      data: { success: true, clientSeq: payload.clientSeq },
    }));
  });

  it("replays a queued clear and removed review flag against the confirmed revision", async () => {
    setLocal({ base: 12, answers: {}, markedForReview: [] });
    mount();
    await screen.findByText("Recovery fixture");
    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/autosave",
        expect.objectContaining({
          attemptId: 200,
          answers: [],
          markedForReview: [],
          clientSeq: 13,
          baseClientSeq: 12,
        }),
      ),
    );
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  });

  it("does not replay offline edits across accounts", async () => {
    setLocal({ base: 12, answers: {}, markedForReview: [] });
    mocks.user = { id: 84, name: "Other learner" };
    const listenerRegistration = vi.spyOn(window, "addEventListener");
    try {
      mount();
      await screen.findByText("Recovery fixture");
      // React can paint the heading before the reconnect effect subscribes.
      // Wait for TestInterface's subscription, not the router/query listeners.
      await waitFor(() =>
        expect(
          listenerRegistration.mock.calls.some(
            ([event, listener]) =>
              event === "online" && listener?.name === "autosave",
          ),
        ).toBe(true),
      );
      fireEvent(window, new Event("online"));
      await waitFor(() =>
        expect(mocks.put).toHaveBeenCalledWith(
          "/api/tests/10/autosave",
          expect.objectContaining({
            answers: [expect.objectContaining({ selectedOption: 1 })],
            markedForReview: [0],
          }),
        ),
      );
      expect(localStorage.getItem(key)).not.toBeNull();
    } finally {
      listenerRegistration.mockRestore();
    }
  });

  it("revalidates preloaded attempt state before applying pending changes on a retake", async () => {
    setLocal({ base: 12, answers: {}, markedForReview: [] });
    mount({
      preloadedAttemptData: prior({ clientSeq: 11 }),
      isReattempt: true,
    });
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(
        "/api/tests/10/start",
        { isReattempt: false },
        expect.anything(),
      ),
    );
    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/autosave",
        expect.objectContaining({ baseClientSeq: 12, clientSeq: 13 }),
      ),
    );
  });
});
