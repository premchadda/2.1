import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TestInterface from "../pages/tests/TestInterface";
import { markFreshAttemptHandoff } from "../shared/utils/attemptStartHandoff.js";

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
function ConfirmRetakeFixture() {
  const navigate = useNavigate();
  return (
    <button
      onClick={() =>
        navigate("/series/tests/10", { state: { isReattempt: true } })
      }
    >
      Confirm reattempt
    </button>
  );
}
const mount = (state, pathname = "/series/tests/10", search = "") =>
  render(
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[{ pathname, search, state }]}>
          <Routes>
            <Route path="/fixture-retake" element={<ConfirmRetakeFixture />} />
            <Route
              path="/test-review/:seriesId/:testId"
              element={<TestInterface />}
            />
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
const setLocal = (body) =>
  localStorage.setItem(
    key,
    JSON.stringify({ attemptId: 200, savedAt: Date.now(), ...body }),
  );

describe("Standard attempt recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.refresh.mockReset();
    mocks.put.mockReset();
    localStorage.clear();
    mocks.user = { id: 42, name: "Learner" };
    mocks.get.mockResolvedValue({ data: { data: {} } });
    mocks.questions.mockResolvedValue({
      questions: [question],
      questionsPinned: true,
    });
    mocks.post.mockResolvedValue({ data: { data: prior() } });
    mocks.put.mockImplementation(async (_url, payload) => ({
      data: { success: true, clientSeq: payload.clientSeq },
    }));
  });

  it("saves a local answer to the server without changing questions", async () => {
    const listener = vi.spyOn(window, "addEventListener");
    const attempt = mount();
    const option = await screen.findByText("Alpha");
    await waitFor(() =>
      expect(
        listener.mock.calls.some(
          ([event, fn]) => event === "online" && fn?.name === "autosave",
        ),
      ).toBe(true),
    );
    listener.mockRestore();
    vi.useFakeTimers();
    try {
      fireEvent.click(option);
      expect(localStorage.getItem(key)).not.toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1199));
      expect(mocks.put).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(mocks.put).toHaveBeenCalledTimes(1);
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/autosave",
        expect.objectContaining({
          attemptId: 200,
          answers: [expect.objectContaining({ selectedOption: 0 })],
          baseClientSeq: 12,
          clientSeq: 13,
        }),
      );
      expect(localStorage.getItem(key)).toBeNull();
    } finally {
      attempt.unmount();
      vi.useRealTimers();
    }
  });

  it("preserves server-recorded per-question time when resuming and submitting", async () => {
    mocks.post.mockResolvedValue({
      data: {
        data: prior({
          answers: [
            {
              questionId: 101,
              questionIndex: 0,
              selectedOption: 1,
              timeSpent: 27,
            },
          ],
          sectionTimers: { General: 27 },
        }),
      },
    });
    mocks.put.mockImplementation(async (url, body) =>
      url.endsWith("/submit")
        ? { data: { success: true, data: { attemptId: 200 } } }
        : { data: { success: true, clientSeq: body.clientSeq } },
    );
    mount();
    await screen.findByText("Alpha");
    fireEvent.click(
      screen.getByRole("button", { name: "Submit", exact: true }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm & Submit" }),
    );
    await screen.findByText("Result for attempt 200");
    const submitted = mocks.put.mock.calls.find(([url]) =>
      url.endsWith("/submit"),
    )[1];
    expect(submitted.answers[0].timeSpent).toBeGreaterThanOrEqual(27);
    expect(submitted.sectionTimers.General).toBeGreaterThanOrEqual(27);
  });

  it("opens confirmation from the final question's Submit footer instead of silently doing nothing", async () => {
    mount();
    await screen.findByText("Alpha");
    fireEvent.click(
      screen.getByRole("button", { name: "Submit", exact: true }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Submit Test Summary" }),
    ).toBeInTheDocument();
    expect(
      mocks.put.mock.calls.filter(([url]) => url.endsWith("/submit")),
    ).toHaveLength(0);
  });

  it.each(["Finish", "Back To Result"])(
    "preserves a copied review URL attempt ID through %s",
    async (button) => {
      const saved = {
        attemptId: "att_exact_review",
        title: "Exact result",
        score: 2,
        questionsPinned: true,
        questions: [{ ...question, userAnswer: 0, correctAnswer: 0 }],
      };
      mocks.get.mockImplementation(async (url) =>
        url.includes("/result/")
          ? { data: { data: saved } }
          : { data: { data: {} } },
      );
      mount(undefined, "/test-review/series/10", "?attemptId=att_exact_review");
      await screen.findByText("Alpha");
      fireEvent.click(
        screen.getByRole("button", { name: button, exact: true }),
      );
      expect(
        await screen.findByText("Result for attempt att_exact_review"),
      ).toBeInTheDocument();
    },
  );

  it("toggles keyboard multiple-choice options without overwriting an existing selection", async () => {
    mocks.questions.mockResolvedValue({
      questions: [
        {
          ...question,
          type: "msq",
          questionType: "msq",
          options: ["Alpha", "Beta", "Gamma"],
          optionIds: ["one", "two", "three"],
        },
      ],
      questionsPinned: true,
    });
    mocks.post.mockResolvedValue({
      data: {
        data: prior({
          answers: [{ questionId: 101, questionIndex: 0, selectedOption: [1] }],
        }),
      },
    });
    mount();
    const one = await screen.findByRole("checkbox", { name: "Option 1" });
    const two = screen.getByRole("checkbox", { name: "Option 2" });
    expect(two).toBeChecked();
    fireEvent.keyDown(window, { key: "1" });
    expect(one).toBeChecked();
    expect(two).toBeChecked();
    fireEvent.keyDown(window, { key: "2" });
    expect(one).toBeChecked();
    expect(two).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Option 3" }));
    expect(JSON.parse(localStorage.getItem(key)).answers).toEqual({
      0: [0, 2],
    });
    fireEvent(window, new Event("online"));
    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/autosave",
        expect.objectContaining({
          answers: [
            expect.objectContaining({
              selectedOption: [0, 2],
              selectedOptionIds: ["one", "three"],
            }),
          ],
        }),
      ),
    );
  });

  it("does not navigate to a mismatched canonical submit receipt or discard local answers", async () => {
    mocks.post.mockResolvedValue({
      data: { data: prior({ attemptId: "att_active" }) },
    });
    mocks.put.mockImplementation(async (url) =>
      url.endsWith("/submit")
        ? { data: { success: true, data: { attemptId: "att_other" } } }
        : Promise.reject(new Error("offline")),
    );
    mount();
    fireEvent.click(await screen.findByText("Alpha"));
    fireEvent.click(screen.getByText("Submit Test"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm & Submit" }),
    );
    await screen.findByText("Test not confirmed as submitted");
    expect(
      screen.queryByText("Result for attempt att_other"),
    ).not.toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith("/api/tests/10/result/att_active");
    expect(
      localStorage.getItem("trstprep_answers_v2:42:att_active"),
    ).not.toBeNull();
  });

  it("suspends standard exam shortcuts while a modal is visible and resumes immediately after close", async () => {
    mount();
    await screen.findByText("Alpha");
    const opener = screen.getByText("Submit Test");
    fireEvent.click(opener);
    const summary = await screen.findByRole("dialog", {
      name: "Submit Test Summary",
    });
    fireEvent.keyDown(summary, { key: "1" });
    fireEvent.keyDown(summary, { key: "c" });
    fireEvent.keyDown(summary, { key: "m" });
    fireEvent.keyDown(summary, { key: "Enter", ctrlKey: true, shiftKey: true });
    expect(localStorage.getItem(key)).toBeNull();
    expect(
      mocks.put.mock.calls.filter(([url]) => url.endsWith("/submit")),
    ).toHaveLength(0);
    fireEvent.keyDown(summary, { key: "Escape" });
    expect(summary).not.toBeInTheDocument();

    // A standalone portal with modal semantics must also block shortcuts,
    // even when it is not one of the route's existing React state flags.
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "alertdialog");
    overlay.setAttribute("aria-modal", "true");
    document.body.append(overlay);
    try {
      fireEvent.keyDown(window, { key: "1" });
      expect(localStorage.getItem(key)).toBeNull();
      overlay.hidden = true;
      fireEvent.keyDown(window, { key: "1" });
      expect(JSON.parse(localStorage.getItem(key)).answers).toEqual({ 0: 0 });
    } finally {
      overlay.remove();
    }
  });

  it("opens the confirmed result without waiting for profile refresh", async () => {
    let finishRefresh;
    mocks.refresh.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
    );
    mocks.put.mockImplementation(async (url, body) =>
      url.endsWith("/submit")
        ? { data: { success: true, data: { attemptId: 200 } } }
        : { data: { success: true, clientSeq: body.clientSeq } },
    );
    const attempt = mount();
    try {
      fireEvent.click(await screen.findByText("Alpha"));
      fireEvent.click(await screen.findByText("Submit Test"));
      fireEvent.click(
        await screen.findByRole("button", { name: "Confirm & Submit" }),
      );
      expect(
        await screen.findByText("Result for attempt 200"),
      ).toBeInTheDocument();
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(key)).toBeNull();
    } finally {
      finishRefresh?.();
      attempt.unmount();
    }
  });

  it("recovers only the exact completed attempt after a lost submit receipt", async () => {
    mocks.put.mockImplementation(async (url, body) => {
      if (url.endsWith("/submit"))
        throw Object.assign(new Error("Lost response"), { status: 409 });
      return { data: { success: true, clientSeq: body.clientSeq } };
    });
    mocks.get.mockImplementation(async (url) =>
      url === "/api/tests/10/result/200"
        ? {
            data: {
              success: true,
              data: { isCompleted: true, attemptId: 200 },
            },
          }
        : { data: { data: {} } },
    );
    const view = mount();
    try {
      fireEvent.click(await screen.findByText("Alpha"));
      fireEvent.click(await screen.findByText("Submit Test"));
      fireEvent.click(
        await screen.findByRole("button", { name: "Confirm & Submit" }),
      );
      expect(
        await screen.findByText(
          "Result for attempt 200",
          {},
          { timeout: 5000 },
        ),
      ).toBeInTheDocument();
      expect(mocks.get).toHaveBeenCalledWith("/api/tests/10/result/200");
      expect(localStorage.getItem(key)).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("keeps the generic 403 rejection visible in the summary without replay or loss of local answers", async () => {
    mocks.put.mockRejectedValue(
      Object.assign(new Error("Sensitive body"), {
        status: 403,
        details: { message: "Sensitive body" },
        diagnostics: {
          status: 403,
          requestId: "request-abc-123",
          vercelId: "bom1::abc-123",
        },
      }),
    );
    const view = mount();
    try {
      fireEvent.click(await screen.findByText("Alpha"));
      fireEvent.click(await screen.findByText("Submit Test"));
      fireEvent.click(
        await screen.findByRole("button", { name: "Confirm & Submit" }),
      );
      expect(
        await screen.findByText("Test not confirmed as submitted"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/HTTP 403.*request-abc-123.*bom1::abc-123/),
      ).toBeInTheDocument();
      expect(screen.queryByText("Sensitive body")).not.toBeInTheDocument();
      expect(
        screen.queryByText("Result for attempt 200"),
      ).not.toBeInTheDocument();
      expect(localStorage.getItem(key)).not.toBeNull();
      expect(mocks.get).not.toHaveBeenCalledWith("/api/tests/10/result/200");
      expect(
        mocks.put.mock.calls.filter(([url]) => url.endsWith("/submit")),
      ).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Return to Test" }));
      fireEvent.click(screen.getByText("Submit Test"));
      expect(
        screen.getByText("Test not confirmed as submitted"),
      ).toBeInTheDocument();
    } finally {
      view.unmount();
    }
  });

  it.each([
    { isCompleted: false, attemptId: 200 },
    { isCompleted: true, attemptId: 201 },
  ])("retains local answer for unconfirmed receipt %o", async (receipt) => {
    mocks.put.mockRejectedValue(
      Object.assign(new Error("Conflict"), { status: 409 }),
    );
    mocks.get.mockImplementation(async (url) =>
      url === "/api/tests/10/result/200"
        ? { data: { success: true, data: receipt } }
        : { data: { data: {} } },
    );
    const view = mount();
    try {
      fireEvent.click(await screen.findByTestId("option-0"));
      expect(JSON.parse(localStorage.getItem(key))).toMatchObject({
        attemptId: 200,
        answers: { 0: 0 },
      });
      fireEvent.click(await screen.findByText("Submit Test"));
      fireEvent.click(
        await screen.findByRole("button", { name: "Confirm & Submit" }),
      );
      expect(
        await screen.findByText("Test not confirmed as submitted"),
      ).toBeInTheDocument();
      expect(mocks.get).toHaveBeenCalledWith("/api/tests/10/result/200");
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/submit",
        expect.objectContaining({
          attemptId: 200,
          answers: [
            expect.objectContaining({ questionIndex: 0, selectedOption: 0 }),
          ],
        }),
      );
      expect(screen.queryByText(/Result for attempt/)).not.toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem(key))).toMatchObject({
        attemptId: 200,
        answers: { 0: 0 },
      });
    } finally {
      view.unmount();
    }
  });

  it.each(["en", "hi"])(
    "renders bundled raw questions from start in %s",
    async (language) => {
      localStorage.setItem("trstprep_language", language);
      mocks.post.mockImplementation(async (url) =>
        url === "/api/tests/10/start"
          ? {
              data: {
                data: prior({
                  questionsPinned: true,
                  preloadedQuestions: [
                    {
                      id: 101,
                      question_type: "mcq",
                      section: "General",
                      question_text: "Bundled question",
                      question_text_hi: "पहला सवाल",
                      options: ["Bundled Alpha", "Bundled Beta"],
                      options_hi: ["पहला विकल्प", "दूसरा विकल्प"],
                      optionIds: ["a", "b"],
                    },
                  ],
                }),
              },
            }
          : { data: { success: true, data: {} } },
      );
      const view = mount();
      try {
        expect(
          await screen.findByText(
            language === "hi" ? "पहला सवाल" : "Bundled question",
          ),
        ).toBeInTheDocument();
        expect(
          await screen.findByText(
            language === "hi" ? "पहला विकल्प" : "Bundled Alpha",
          ),
        ).toBeInTheDocument();
        expect(
          screen.queryByText("Loading question..."),
        ).not.toBeInTheDocument();
        expect(mocks.questions).not.toHaveBeenCalled();
        expect(mocks.post).toHaveBeenCalledWith(
          "/api/tests/10/start",
          expect.objectContaining({ includeQuestions: true }),
          expect.anything(),
        );
      } finally {
        view.unmount();
      }
    },
  );

  it("does not expose editable preloaded questions before buffered resume validates the exact attempt", async () => {
    setLocal({
      base: 12,
      answers: { 0: 0 },
      markedForReview: [0],
      currentSection: "General",
    });
    let finishStart;
    mocks.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishStart = resolve;
        }),
    );
    const view = mount({
      preloadedTest: { id: 10, title: "Recovery fixture", duration: 60 },
      preloadedAttemptData: prior(),
      preloadedQuestions: [question],
      preloadedQuestionAttemptId: 200,
      preloadedQuestionsPinned: true,
    });
    try {
      const loadingSkeleton = screen.getByLabelText("Loading Assessment");
      expect(loadingSkeleton).toBeInTheDocument();
      expect(screen.queryByTestId("option-0")).not.toBeInTheDocument();
      expect(mocks.post).toHaveBeenCalledTimes(1);
      await act(async () => finishStart({ data: { data: prior() } }));
      const option = await screen.findByTestId("option-1");
      // The decorative loading tree must unmount instead of reusing footer
      // nodes as question content (observed layout shift in Chromium).
      expect(loadingSkeleton).not.toBeInTheDocument();
      // Resume accepted; the scoped journal now records any subsequent input.
      fireEvent.click(option);
      expect(JSON.parse(localStorage.getItem(key))).toMatchObject({
        attemptId: 200,
        answers: { 0: 1 },
      });
    } finally {
      view.unmount();
    }
  });

  it("does not restart an already prepared attempt after an earlier document reload", async () => {
    const original = window.performance.getEntriesByType;
    Object.defineProperty(window.performance, "getEntriesByType", {
      configurable: true,
      value: vi.fn().mockReturnValue([{ type: "reload" }]),
    });
    const started = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(started);
    markFreshAttemptHandoff(42, 200, started - 5000);
    const view = mount({
      preloadedTest: { id: 10, title: "Recovery fixture", duration: 60 },
      preloadedAttemptData: prior({
        serverTime: new Date(started - 5000).toISOString(),
        serverEndTime: new Date(started + 3_550_000).toISOString(),
      }),
      preloadedQuestions: [question],
      preloadedQuestionAttemptId: 200,
      preloadedQuestionsPinned: true,
    });
    try {
      await screen.findByText("Fixture question one");
      expect(mocks.post).not.toHaveBeenCalled();
      expect(mocks.questions).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText("Submit Test"));
      expect(screen.getAllByText("00m 50s").length).toBeGreaterThan(0);
    } finally {
      view.unmount();
      now.mockRestore();
      Object.defineProperty(window.performance, "getEntriesByType", {
        configurable: true,
        value: original,
      });
    }
  });

  it("freezes answering time on the summary without extending the deadline", async () => {
    const started = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(started);
    const attempt = mount({
      preloadedAttemptData: prior({
        serverEndTime: new Date(started + (3600 - 26) * 1000).toISOString(),
      }),
    });
    try {
      fireEvent.click(await screen.findByText("Submit Test"));
      expect(screen.getAllByText("00m 26s").length).toBeGreaterThan(0);

      // Move the clock forward without spending time answering.
      now.mockReturnValue(started + 32_000);
      expect(screen.queryByText("00m 58s")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Confirm & Submit" }));
      await waitFor(() =>
        expect(mocks.put).toHaveBeenCalledWith(
          "/api/tests/10/submit",
          expect.objectContaining({ timeSpent: 58, answeringTimeSeconds: 26 }),
        ),
      );
    } finally {
      attempt.unmount();
      now.mockRestore();
    }
  });

  it("resumes answering time on return without counting either summary visit", async () => {
    const started = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(started);
    const attempt = mount({
      preloadedAttemptData: prior({
        serverEndTime: new Date(started + (3600 - 26) * 1000).toISOString(),
      }),
    });
    try {
      fireEvent.click(await screen.findByText("Submit Test"));
      now.mockReturnValue(started + 10_000);
      fireEvent.click(screen.getByRole("button", { name: "Return to Test" }));
      now.mockReturnValue(started + 14_000);
      fireEvent.click(screen.getByText("Submit Test"));
      expect(screen.getAllByText("00m 30s").length).toBeGreaterThan(0);
      now.mockReturnValue(started + 19_000);
      fireEvent.click(screen.getByRole("button", { name: "Confirm & Submit" }));
      await waitFor(() =>
        expect(mocks.put).toHaveBeenCalledWith(
          "/api/tests/10/submit",
          expect.objectContaining({ timeSpent: 45, answeringTimeSeconds: 30 }),
        ),
      );
    } finally {
      attempt.unmount();
      now.mockRestore();
    }
  });

  it("submits if the overall deadline expires with the summary open", async () => {
    vi.useFakeTimers();
    const started = Date.now();
    mocks.put.mockResolvedValue({
      data: { success: true, data: { attemptId: 200 } },
    });
    let attempt;
    try {
      await act(async () => {
        attempt = mount({
          preloadedAttemptData: prior({
            serverEndTime: new Date(started + 2_000).toISOString(),
          }),
        });
      });
      fireEvent.click(screen.getByText("Submit Test"));
      expect(
        screen.getByRole("button", { name: "Confirm & Submit" }),
      ).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(1999));
      const submitCalls = () =>
        mocks.put.mock.calls.filter(([url]) => url === "/api/tests/10/submit");
      expect(submitCalls()).toHaveLength(0);
      expect(
        screen.getByRole("button", { name: "Confirm & Submit" }),
      ).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(screen.getByText("Result for attempt 200")).toBeInTheDocument();
      expect(submitCalls()).toHaveLength(1);
      expect(mocks.put).toHaveBeenCalledWith(
        "/api/tests/10/submit",
        expect.objectContaining({
          attemptId: 200,
          timeSpent: 3600,
          answeringTimeSeconds: 3598,
        }),
      );
    } finally {
      attempt?.unmount();
      vi.useRealTimers();
    }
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

  it("an explicit fresh reattempt navigation still starts a new attempt", async () => {
    const view = mount(undefined, "/fixture-retake");
    try {
      fireEvent.click(screen.getByText("Confirm reattempt"));
      await screen.findByText("Alpha");
      expect(mocks.post).toHaveBeenCalledWith(
        "/api/tests/10/start",
        { isReattempt: true, includeQuestions: true },
        expect.anything(),
      );
    } finally {
      view.unmount();
    }
  });

  it("loads copied historical review from the exact attempt with no state", async () => {
    mocks.get.mockResolvedValue({
      data: {
        data: {
          attemptId: "att-old",
          timeSpent: 65,
          questionsPinned: true,
          questions: [
            { ...question, questionText: "Historic first question" },
            { ...question, id: 102, questionText: "Historic second question" },
          ],
        },
      },
    });
    const view = mount(
      undefined,
      "/test-review/series/10",
      "?attemptId=att-old&question=1",
    );
    try {
      await waitFor(() =>
        expect(mocks.get).toHaveBeenCalledWith(
          "/api/tests/10/result/att-old",
          expect.anything(),
        ),
      );
      expect(
        await screen.findByText("Historic second question"),
      ).toBeInTheDocument();
      expect(
        mocks.get.mock.calls.some(([url]) => url === "/api/tests/10/result"),
      ).toBe(false);
      expect(screen.getByText("01:05")).toBeInTheDocument();
      expect(mocks.post).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("never uses stale navigation result data for another exact attempt", async () => {
    mocks.get.mockResolvedValue({
      data: {
        data: {
          attemptId: "att-new",
          questions: [{ ...question, questionText: "New attempt question" }],
        },
      },
    });
    const view = mount(
      {
        attemptId: "att-old",
        resultData: {
          attemptId: "att-old",
          questions: [{ ...question, questionText: "Old attempt question" }],
        },
      },
      "/test-review/series/10",
      "?attemptId=att-new",
    );
    try {
      expect(
        await screen.findByText("New attempt question"),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Old attempt question"),
      ).not.toBeInTheDocument();
      expect(mocks.post).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("rejects an ambiguous review attempt and does not start or fetch latest", async () => {
    const view = mount(
      undefined,
      "/test-review/series/10",
      "?attemptId=att-old&attemptId=att-new",
    );
    try {
      expect(await screen.findByText("Invalid attempt ID")).toBeInTheDocument();
      expect(
        mocks.get.mock.calls.some(([url]) => url.includes("/result")),
      ).toBe(false);
      expect(mocks.post).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("legacy review URL never creates a test if the result is unavailable", async () => {
    const view = mount(undefined, "/test-review/series/10");
    try {
      await waitFor(() =>
        expect(mocks.get).toHaveBeenCalledWith(
          "/api/tests/10/result",
          expect.anything(),
        ),
      );
      expect(
        await screen.findByText(
          "No completed attempt questions are available for review",
        ),
      ).toBeInTheDocument();
      expect(mocks.post).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("a direct restored route requests resume only and cannot silently create an attempt", async () => {
    const view = mount();
    try {
      await screen.findByText("Alpha");
      expect(mocks.post).toHaveBeenCalledWith(
        "/api/tests/10/start",
        expect.objectContaining({ resumeOnly: true, isReattempt: false }),
        expect.anything(),
      );
    } finally {
      view.unmount();
    }
  });

  it("keeps the local journal if the server reports the exact attempt no longer active", async () => {
    setLocal({ base: 12, answers: { 0: 1 }, markedForReview: [] });
    mocks.post.mockRejectedValueOnce(
      Object.assign(new Error("No active attempt"), {
        status: 409,
        details: {
          code: "ATTEMPT_RESUME_UNAVAILABLE",
          message: "This attempt is no longer active.",
        },
      }),
    );
    const view = mount({ preloadedAttemptData: prior({ clientSeq: 11 }) });
    try {
      await waitFor(() =>
        expect(mocks.post).toHaveBeenCalledWith(
          "/api/tests/10/start",
          expect.objectContaining({ resumeOnly: true, resumeAttemptId: 200 }),
          expect.anything(),
        ),
      );
      expect(localStorage.getItem(key)).not.toBeNull();
      expect(mocks.put).not.toHaveBeenCalled();
    } finally {
      view.unmount();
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
        {
          isReattempt: false,
          includeQuestions: true,
          resumeOnly: true,
          resumeAttemptId: 200,
        },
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
