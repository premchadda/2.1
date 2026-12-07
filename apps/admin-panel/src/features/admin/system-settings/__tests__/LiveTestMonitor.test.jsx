import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import LiveTestMonitor from "../LiveTestMonitor";
import { getLiveExamKey, getLiveExamPhase } from "../liveExamLifecycle";

const { getLiveTests } = vi.hoisted(() => ({ getLiveTests: vi.fn() }));
vi.mock("../../../../shared/lib/dataService", () => ({
  adminAPI: { getLiveTests },
}));
vi.mock("../../../../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { permissions: ["tests:view", "analytics:view"] } }),
}));
vi.mock("../../../../shared/hooks/useWebSocket", () => {
  const unsubscribe = vi.fn();
  const on = vi.fn(() => unsubscribe);
  const emit = vi.fn();
  return { useWebSocket: () => ({ isConnected: false, on, emit }) };
});
vi.mock("../../assessments-quizzes/LiveProctoringConsole", () => ({
  default: ({ embeddedTestId, incidentsOnly }) => (
    <p>
      {incidentsOnly ? "Incidents" : "Proctoring"} for live row {embeddedTestId}
    </p>
  ),
}));

it("derives schedule phases from publication, status and the actual window", () => {
  const exam = {
    status: "published",
    startTime: "2026-01-20T09:00:00Z",
    endTime: "2026-01-20T10:00:00Z",
  };
  expect(getLiveExamPhase(exam, Date.parse("2026-01-20T08:59:59Z"))).toBe(
    "scheduled",
  );
  expect(getLiveExamPhase(exam, Date.parse(exam.startTime))).toBe("ongoing");
  expect(getLiveExamPhase(exam, Date.parse(exam.endTime))).toBe("completed");
  expect(
    getLiveExamPhase(
      { ...exam, status: "cancelled" },
      Date.parse(exam.startTime),
    ),
  ).toBe("cancelled");
  expect(
    getLiveExamPhase({ ...exam, status: "draft" }, Date.parse(exam.startTime)),
  ).toBe("unscheduled");
  expect(getLiveExamKey({ liveTestId: 12, testId: 12 })).not.toEqual(
    getLiveExamKey({ testId: 12 }),
  );
});

it("loads more exams and preserves their separate assessment and proctoring IDs", async () => {
  getLiveTests
    .mockResolvedValueOnce({
      data: {
        data: [
          {
            testId: 20,
            liveTestId: 32,
            testTitle: "Upcoming Mock",
            startTime: "2099-01-01T09:00:00Z",
          },
        ],
        pagination: { totalPages: 2 },
      },
    })
    .mockResolvedValueOnce({
      data: {
        data: [
          {
            testId: 21,
            liveTestId: 45,
            testTitle: "Finished Mock",
            status: "completed",
          },
        ],
        pagination: { totalPages: 2 },
      },
    });
  render(
    <MemoryRouter>
      <LiveTestMonitor />
    </MemoryRouter>,
  );
  expect(await screen.findByText("Upcoming Mock")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Completed" }));
  expect(screen.queryByText("Upcoming Mock")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Load more exams" }));
  const exam = await screen.findByRole("button", { name: /Finished Mock/ });
  fireEvent.click(exam);
  expect(screen.getByRole("link", { name: "Rankings" })).toHaveAttribute(
    "href",
    "/admin/leaderboards?testId=21",
  );
  fireEvent.click(screen.getByRole("button", { name: "Incidents" }));
  expect(
    await screen.findByText("Incidents for live row 45"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear selected exam" }));
  expect(screen.getByRole("button", { name: "Incidents" })).toBeDisabled();
});
