import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiIsCancel: vi.fn(() => false),
  telemetryStart: vi.fn(),
  telemetryStop: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("../shared/lib/dataService", () => ({
  api: {
    get: (...args) => mocks.apiGet(...args),
    post: (...args) => mocks.apiPost(...args),
    isCancel: (...args) => mocks.apiIsCancel(...args),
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

vi.mock("../shared/components/common/ConfirmModal", () => ({
  useConfirm: () => ({
    confirm: vi.fn().mockResolvedValue(true),
    ConfirmDialog: null,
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
              answers: { 0: "Opt A" },
              questions: [
                {
                  id: 101,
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

  it("auto-submits exactly once when server deadline expires", async () => {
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
        return { data: { success: true, data: { attemptId: 502, score: 2 } } };
      }
      return { data: {} };
    });

    renderLiveInterface("42");

    await waitFor(() => {
      expect(screen.getByText("Quick Live")).toBeTruthy();
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 1200));
    });

    await waitFor(() => {
      expect(screen.getByTestId("live-results-page")).toBeTruthy();
    });
    const submitCalls = mocks.apiPost.mock.calls.filter(
      ([url]) => url === "/api/live-tests/42/attempt",
    );
    expect(submitCalls).toHaveLength(1);
  });
});
