import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  waitFor,
  act,
  fireEvent,
} from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  telemetryStart: vi.fn(),
  telemetryStop: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("../shared/lib/dataService", () => ({
  api: {
    get: (...args) => mocks.apiGet(...args),
    post: (...args) => mocks.apiPost(...args),
  },
  dataService: {
    clearCacheForEndpoint: vi.fn(),
  },
}));

vi.mock("../shared/lib/telemetry", () => ({
  default: {
    start: (...args) => mocks.telemetryStart(...args),
    stop: (...args) => mocks.telemetryStop(...args),
  },
}));

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({
    socket: null,
    on: () => () => {},
    emit: vi.fn(),
  }),
}));

vi.mock("react-hot-toast", () => ({
  toast: {
    error: (...args) => mocks.toastError(...args),
    success: vi.fn(),
  },
}));

import LiveTestInterface from "../pages/tests/LiveTestInterface.jsx";

function renderLiveInterface(liveTestId = "42") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter
          initialEntries={[`/live-tests/${liveTestId}`]}
          future={ROUTER_FUTURE_FLAGS}
        >
          <Routes>
            <Route
              path="/live-tests/:liveTestId"
              element={<LiveTestInterface />}
            />
            <Route
              path="/live-test-results/:liveTestId"
              element={<div data-testid="live-results-page">Results Page</div>}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

describe("LiveTestInterface timing, reconnect & canonical question rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window._liveTestSubmitting = false;
  });

  afterEach(() => {
    vi.useRealTimers();
    window._liveTestSubmitting = false;
  });

  it("merges startData.questions, hydrates saved answers on reconnect, and enforces server deadlineAt", async () => {
    const now = Date.now();
    // Simulate client clock 5 minutes behind serverTime; remaining server window is 120s
    const serverNow = new Date(now + 5 * 60_000).toISOString();
    const serverDeadline = new Date(now + 5 * 60_000 + 120_000).toISOString();

    mocks.apiGet.mockImplementation(async (url) => {
      if (url === "/api/live-tests/42") {
        return {
          data: {
            data: {
              id: 42,
              test_id: 99,
              title: "All India Live Mock",
              duration: 60,
            },
          },
        };
      }
      if (url === "/api/live-tests/42/live-rank") {
        throw Object.assign(new Error("Not found"), { status: 404 });
      }
      return { data: {} };
    });

    mocks.apiPost.mockImplementation(async (url) => {
      if (url === "/api/live-tests/42/start") {
        return {
          data: {
            data: {
              attemptId: 501,
              duration: 60,
              serverTime: serverNow,
              deadlineAt: serverDeadline,
              remainingSeconds: 120,
              answers: { "live:501:0": "uuid-a" },
              answerVersions: { "live:501:0": 1 },
              questions: [
                {
                  id: 101,
                  attemptQuestionId: "live:501:0",
                  text: "Fill {{blank:1}} carefully.",
                  questionText: "Fill {{blank:1}} carefully.",
                  type: "single_correct",
                  questionType: "single_correct",
                  options: [{ text: "Opt A" }, { text: "Opt B" }],
                  optionIds: ["uuid-a", "uuid-b"],
                  passageId: 7,
                  passage: "Shared passage with {{blank:1}}.",
                  passageTitle: "Reading Passage",
                  directions: "Pick the right option.",
                  questionFormat: "cloze",
                  marks: 2,
                  negative_marks: 0.5,
                },
              ],
            },
          },
        };
      }
      return { data: { data: {} } };
    });

    renderLiveInterface("42");

    await waitFor(() => {
      expect(screen.getByText("All India Live Mock")).toBeTruthy();
    });

    // Canonical passage, directions, cloze blank, and option rendering
    expect(screen.getByText("Reading Passage")).toBeTruthy();
    expect(screen.getByText(/Pick the right option/)).toBeTruthy();
    expect(screen.getByText("Opt A")).toBeTruthy();
    expect(screen.getByText("Opt B")).toBeTruthy();

    // Hydrated saved answer from reconnect -> 1 of 1 answered
    expect(screen.getByText("1 of 1 answered")).toBeTruthy();

    // Timer reflects server remaining ~2:00 (02:00), NOT full 60:00 or skewed 07:00
    expect(screen.getByText(/02:00|01:59/)).toBeTruthy();
  });

  it("posts stable option and placement identities even while earlier saves are pending", async () => {
    const now = Date.now();
    mocks.apiGet.mockResolvedValue({
      data: { data: { title: "Stable Identity", duration: 60 } },
    });
    mocks.apiPost.mockImplementation((url) => {
      if (url.endsWith("/start"))
        return Promise.resolve({
          data: {
            data: {
              attemptId: 550,
              serverTime: new Date(now).toISOString(),
              deadlineAt: new Date(now + 120_000).toISOString(),
              questions: [
                {
                  id: 1,
                  text: "Duplicate label",
                  type: "mcq",
                  options: ["Choice", "Choice"],
                  optionIds: ["uuid-a", "uuid-b"],
                  attemptQuestionId: "live:550:0",
                },
              ],
            },
          },
        });
      if (url.endsWith("/save-answer")) return new Promise(() => {});
      return Promise.resolve({ data: { data: { score: 2 } } });
    });
    renderLiveInterface();
    const [first, second] = await screen.findAllByRole("radio");
    fireEvent.click(first);
    fireEvent.click(second);
    expect(second.checked).toBe(true);
    const saves = mocks.apiPost.mock.calls.filter(([url]) =>
      url.endsWith("/save-answer"),
    );
    expect(saves.map(([, input]) => input)).toMatchObject([
      { attemptId: 550, attemptQuestionId: "live:550:0", answer: "uuid-a" },
      { attemptId: 550, attemptQuestionId: "live:550:0", answer: "uuid-b" },
    ]);
    expect(saves[1][1].sequence).toBeGreaterThan(saves[0][1].sequence);

    fireEvent.click(screen.getByRole("button", { name: /submit test/i }));
    await screen.findByRole("dialog", { name: "Submit Test?" });
    fireEvent.click(
      screen.getByRole("button", { name: "Submit", exact: true }),
    );
    await screen.findByTestId("live-results-page");
    expect(mocks.apiPost).toHaveBeenCalledWith("/api/live-tests/42/attempt", {
      attemptId: 550,
      answers: { "live:550:0": "uuid-b" },
      answerVersions: { "live:550:0": saves[1][1].sequence },
    });
  });

  it("blocks live exam shortcuts during submit confirmation and restores them on cancel", async () => {
    const now = Date.now();
    mocks.apiGet.mockResolvedValue({
      data: { data: { title: "Keyboard fixture", duration: 60 } },
    });
    mocks.apiPost.mockImplementation(async (url) => {
      if (url.endsWith("/start"))
        return {
          data: {
            data: {
              attemptId: 551,
              serverTime: new Date(now).toISOString(),
              deadlineAt: new Date(now + 120_000).toISOString(),
              questions: [
                {
                  id: 1,
                  text: "First keyboard question",
                  type: "mcq",
                  options: ["Alpha", "Beta"],
                  optionIds: ["a", "b"],
                  attemptQuestionId: "live:551:0",
                },
                {
                  id: 2,
                  text: "Second keyboard question",
                  type: "mcq",
                  options: ["Gamma", "Delta"],
                  optionIds: ["c", "d"],
                  attemptQuestionId: "live:551:1",
                },
              ],
            },
          },
        };
      return { data: { success: true, data: {} } };
    });
    renderLiveInterface();
    await screen.findByText("First keyboard question");
    const opener = screen.getByRole("button", { name: /submit test/i });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Submit Test?" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const submit = screen.getByRole("button", { name: "Submit", exact: true });
    expect(cancel).toHaveFocus();
    for (const key of [
      "1",
      "2",
      "n",
      "ArrowRight",
      "p",
      "ArrowLeft",
      "m",
      "c",
      "s",
    ]) {
      fireEvent.keyDown(cancel, { key });
    }
    expect(screen.getByText("First keyboard question")).toBeInTheDocument();
    expect(screen.getAllByRole("radio").every((input) => !input.checked)).toBe(
      true,
    );
    expect(
      mocks.apiPost.mock.calls.filter(
        ([url]) => url.endsWith("/save-answer") || url.endsWith("/attempt"),
      ),
    ).toHaveLength(0);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true });
    expect(submit).toHaveFocus();
    fireEvent.keyDown(submit, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    fireEvent.keyDown(opener, { key: "2" });
    expect(screen.getAllByRole("radio")[1]).toBeChecked();
    expect(
      mocks.apiPost.mock.calls.find(([url]) =>
        url.endsWith("/save-answer"),
      )?.[1],
    ).toMatchObject({
      attemptId: 551,
      attemptQuestionId: "live:551:0",
      answer: "b",
    });
    fireEvent.keyDown(opener, { key: "ArrowRight" });
    expect(screen.getByText("Second keyboard question")).toBeInTheDocument();
    fireEvent.keyDown(opener, { key: "s" });
    expect(
      await screen.findByRole("dialog", { name: "Submit Test?" }),
    ).toBeInTheDocument();
  });

  it("shows View Results link cleanly when start returns ATTEMPT_ALREADY_COMPLETED", async () => {
    mocks.apiGet.mockResolvedValue({
      data: {
        data: { id: 42, test_id: 99, title: "Live Mock", duration: 60 },
      },
    });
    mocks.apiPost.mockRejectedValue(
      Object.assign(new Error("Live test attempt is already completed"), {
        status: 409,
        details: {
          code: "ATTEMPT_ALREADY_COMPLETED",
          message: "Live test attempt is already completed",
        },
      }),
    );

    renderLiveInterface("42");

    await waitFor(() => {
      expect(
        screen.getByText("Live test attempt is already completed"),
      ).toBeTruthy();
    });
    expect(screen.getByRole("link", { name: "View Results" })).toBeTruthy();
    expect(screen.queryByText("Test not found")).toBeNull();
  });

  it.each([false, true])(
    "auto-submits exactly once at the server deadline (early wake=%s)",
    async (earlyWake) => {
      vi.useFakeTimers();
      let shortened = false;
      const fakeSetTimeout = globalThis.setTimeout.bind(globalThis);
      const timerSpy = vi
        .spyOn(globalThis, "setTimeout")
        .mockImplementation((callback, delay, ...args) => {
          if (earlyWake && !shortened && delay === 1000) {
            shortened = true;
            return fakeSetTimeout(callback, 999, ...args);
          }
          return fakeSetTimeout(callback, delay, ...args);
        });
      const now = Date.now();
      mocks.apiGet.mockImplementation(async (url) => {
        if (url === "/api/live-tests/42") {
          return {
            data: {
              data: { id: 42, test_id: 99, title: "Quick Live", duration: 60 },
            },
          };
        }
        throw Object.assign(new Error("Not found"), { status: 404 });
      });

      mocks.apiPost.mockImplementation(async (url) => {
        if (url === "/api/live-tests/42/start") {
          return {
            data: {
              data: {
                attemptId: 502,
                duration: 60,
                serverTime: new Date(now).toISOString(),
                deadlineAt: new Date(now + 1000).toISOString(),
                questions: [
                  {
                    id: 1,
                    attemptQuestionId: "live:502:0",
                    optionIds: ["uuid-a", "uuid-b"],
                    text: "Q1",
                    type: "mcq",
                    options: ["A", "B"],
                  },
                ],
              },
            },
          };
        }
        if (url === "/api/live-tests/42/attempt") {
          return {
            data: { success: true, data: { attemptId: 502, score: 2 } },
          };
        }
        return { data: {} };
      });

      const submitCalls = () =>
        mocks.apiPost.mock.calls.filter(
          ([url]) => url === "/api/live-tests/42/attempt",
        );
      let view;
      try {
        await act(async () => {
          view = renderLiveInterface("42");
        });
        expect(screen.getByText("Quick Live")).toBeTruthy();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(999);
        });
        expect(submitCalls()).toHaveLength(0);
        if (earlyWake) expect(shortened).toBe(true);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1);
        });
        expect(screen.getByTestId("live-results-page")).toBeTruthy();
        expect(submitCalls()).toHaveLength(1);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
        expect(submitCalls()).toHaveLength(1);
      } finally {
        view?.unmount();
        timerSpy.mockRestore();
        vi.useRealTimers();
      }
    },
  );
});
