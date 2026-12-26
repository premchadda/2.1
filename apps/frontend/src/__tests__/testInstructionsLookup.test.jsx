import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { toast } from "react-hot-toast";
import TestInstructions from "../pages/tests/TestInstructions.jsx";
import {
  apiClient,
  clearCache,
  testsAPI,
  seriesAPI,
} from "../shared/lib/dataService.js";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1, name: "Learner" } }),
}));

const paper = {
  id: 41,
  slug: "cgl-mock",
  public_id: "4a6edd12-52d6-4ca4-a803-907bdd9a4c2d",
  title: "CGL learner paper",
  status: "published",
  duration: 60,
  totalQuestions: 100,
  totalMarks: 200,
};
const reply = (value) => ({ data: { data: value } });
const notFound = { status: 404 };

const direct = vi.spyOn(testsAPI, "getById");
const bySeries = vi.spyOn(testsAPI, "getBySeriesId");
const allTests = vi.spyOn(testsAPI, "getAll");
const series = vi.spyOn(seriesAPI, "getById");
const allSeries = vi.spyOn(seriesAPI, "getAll");
const start = vi.spyOn(apiClient, "post");

function AttemptRouteFixture() {
  const { state } = useLocation();
  return <pre data-testid="attempt-route">{JSON.stringify(state)}</pre>;
}

const open = (id) =>
  render(
    <MemoryRouter initialEntries={[`/series/cgl/${id}/instructions`]}>
      <Link to="/series/cgl/new-paper/instructions">Next paper</Link>
      <Routes>
        <Route
          path="/series/:seriesSlug/:testId/instructions"
          element={<TestInstructions />}
        />
        <Route
          path="/:seriesSlug/tests/:testId"
          element={<AttemptRouteFixture />}
        />
      </Routes>
    </MemoryRouter>,
  );

describe("Test Instructions catalog lookup", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    clearCache();
    series.mockResolvedValue(reply({ id: 1, title: "CGL series" }));
    allSeries.mockResolvedValue(reply([]));
    bySeries.mockResolvedValue(reply([]));
    allTests.mockResolvedValue(reply([]));
  });

  it("shows locked access from the exact test without reading either fallback", async () => {
    direct.mockResolvedValueOnce(reply({ ...paper, is_pro: true }));
    open(paper.public_id);
    expect(
      await screen.findByRole("heading", { name: paper.title }),
    ).toBeInTheDocument();
    expect(screen.getByText("Pro Pass Required")).toBeInTheDocument();
    expect(bySeries).not.toHaveBeenCalled();
    expect(allTests).not.toHaveBeenCalled();
  });

  it("requests optional revision preparation without starting or blocking instructions", async () => {
    direct.mockResolvedValueOnce(reply({ ...paper, canPrepareRevision: true }));
    start.mockImplementation(() => new Promise(() => {}));
    open(paper.public_id);
    expect(
      await screen.findByRole("heading", { name: paper.title }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        `/api/tests/${paper.public_id}/prepare`,
        {},
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    expect(start.mock.calls.every(([url]) => !url.endsWith("/start"))).toBe(
      true,
    );
  });

  it("normalizes raw camelCase bilingual questions before navigating to the attempt", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      direct.mockResolvedValueOnce(reply(paper));
      start.mockResolvedValueOnce(
        reply({
          attemptId: "attempt-41",
          questionsPinned: true,
          preloadedQuestions: [
            {
              id: 101,
              questionText: "English question",
              questionTextHi: "हिंदी सवाल",
              options: ["English choice"],
              optionsHi: ["हिंदी विकल्प"],
              optionIds: ["opt-1"],
            },
          ],
        }),
      );
      open(paper.public_id);
      fireEvent.click(
        (
          await screen.findAllByRole("checkbox", { name: /read and agree/i })
        )[0],
      );
      fireEvent.click(screen.getAllByRole("button", { name: "Start Test" })[0]);
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
      }
      const state = JSON.parse(
        (await screen.findByTestId("attempt-route", {}, { timeout: 8000 }))
          .textContent,
      );
      expect(state.preloadedQuestionAttemptId).toBe("attempt-41");
      expect(state.preloadedQuestionsPinned).toBe(true);
      expect(state.preloadedQuestions[0]).toMatchObject({
        text: { en: "English question", hi: "हिंदी सवाल" },
        options: { en: ["English choice"], hi: ["हिंदी विकल्प"] },
        optionIds: ["opt-1"],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts the learner attempt without requesting freshly loaded test details again", async () => {
    direct.mockResolvedValueOnce(reply(paper));
    start.mockResolvedValueOnce(reply({}));
    open(paper.public_id);
    const agreement = await screen.findAllByRole("checkbox", {
      name: /read and agree/i,
    });
    fireEvent.click(agreement[0]);
    fireEvent.click(screen.getAllByRole("button", { name: "Start Test" })[0]);
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith("/api/tests/41/start", {
        isReattempt: false,
        includeQuestions: true,
      }),
    );
    expect(direct).toHaveBeenCalledTimes(1);
  });

  it.each([paper.id, paper.slug, paper.public_id])(
    "resolves legacy identifier %s from its own series before the full catalog",
    async (id) => {
      direct.mockRejectedValueOnce(notFound);
      bySeries.mockResolvedValueOnce(reply([{ ...paper, is_pyq: true }]));
      open(id);
      expect(
        await screen.findByRole("heading", { name: paper.title }),
      ).toBeInTheDocument();
      expect(bySeries).toHaveBeenCalledTimes(1);
      expect(allTests).not.toHaveBeenCalled();
    },
  );

  it("retains a single global fallback when the exact and scoped lookup miss", async () => {
    direct.mockRejectedValueOnce(notFound);
    allTests.mockResolvedValueOnce(reply([paper]));
    open(paper.slug);
    expect(
      await screen.findByRole("heading", { name: paper.title }),
    ).toBeInTheDocument();
    expect(bySeries).toHaveBeenCalledTimes(1);
    expect(allTests).toHaveBeenCalledTimes(1);
    expect(bySeries.mock.invocationCallOrder[0]).toBeLessThan(
      allTests.mock.invocationCallOrder[0],
    );
  });

  it.each([
    { status: 403 },
    { status: 503 },
    { status: 404, details: { code: "TEST_UNAVAILABLE" } },
  ])("does not mask a test denial or outage: %o", async (error) => {
    direct.mockRejectedValueOnce(error);
    open(paper.slug);
    expect(await screen.findByText("Test Not Found")).toBeInTheDocument();
    expect(bySeries).not.toHaveBeenCalled();
    expect(allTests).not.toHaveBeenCalled();
  });

  it("does not start fallback requests after a learner navigates away", async () => {
    let rejectOld;
    direct
      .mockImplementationOnce(
        () => new Promise((_resolve, reject) => (rejectOld = reject)),
      )
      .mockResolvedValueOnce(reply({ ...paper, title: "New paper" }));
    open(paper.slug);
    await waitFor(() => expect(direct).toHaveBeenCalledTimes(1));
    const signal = direct.mock.calls[0][1].signal;
    fireEvent.click(screen.getByRole("link", { name: "Next paper" }));
    expect(
      await screen.findByRole("heading", { name: "New paper" }),
    ).toBeInTheDocument();
    expect(signal.aborted).toBe(true);
    await act(async () => rejectOld(notFound));
    expect(bySeries).not.toHaveBeenCalled();
    expect(allTests).not.toHaveBeenCalled();
  });

  it("navigates to /test/default/:testId when no series slug or id is present", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      direct.mockResolvedValueOnce(reply(paper));
      start.mockResolvedValueOnce(reply({}));
      render(
        <MemoryRouter initialEntries={[`/instructions/${paper.public_id}`]}>
          <Routes>
            <Route
              path="/instructions/:testId"
              element={<TestInstructions />}
            />
            <Route
              path="/test/:seriesId/:testId"
              element={<div data-testid="test-interface">Interface</div>}
            />
            <Route
              path="*"
              element={<div data-testid="not-found">Not found</div>}
            />
          </Routes>
        </MemoryRouter>,
      );
      const agreement = await screen.findAllByRole("checkbox", {
        name: /read and agree/i,
      });
      fireEvent.click(agreement[0]);
      fireEvent.click(screen.getAllByRole("button", { name: "Start Test" })[0]);
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
      }
      expect(await screen.findByTestId("test-interface")).toBeInTheDocument();
      expect(screen.queryByTestId("not-found")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("surfaces POST /api/tests/:id/start errors instead of navigating blindly", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const errorSpy = vi.spyOn(toast, "error").mockImplementation(() => {});
    try {
      direct.mockResolvedValueOnce(reply(paper));
      start.mockRejectedValueOnce(new Error("Attempt limit reached"));
      render(
        <MemoryRouter
          initialEntries={[`/series/cgl/${paper.public_id}/instructions`]}
        >
          <Routes>
            <Route
              path="/series/:seriesSlug/:testId/instructions"
              element={<TestInstructions />}
            />
            <Route
              path="/:seriesSlug/tests/:testId"
              element={<div data-testid="test-interface">Interface</div>}
            />
          </Routes>
        </MemoryRouter>,
      );
      const agreement = await screen.findAllByRole("checkbox", {
        name: /read and agree/i,
      });
      fireEvent.click(agreement[0]);
      fireEvent.click(screen.getAllByRole("button", { name: "Start Test" })[0]);
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
      }
      await waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith("Attempt limit reached", {
          id: "start-test-error",
        }),
      );
      expect(screen.queryByTestId("test-interface")).toBeNull();
    } finally {
      errorSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
