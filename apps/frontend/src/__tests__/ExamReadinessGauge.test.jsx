import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import ExamReadinessGauge from "../pages/dashboard/components/ExamReadinessGauge";
import { api } from "../shared/lib/dataService";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

vi.mock("../shared/lib/dataService", () => ({ api: { get: vi.fn() } }));
const response = (data) => ({ data: { data } });
const benchmarks = [
  { id: 12, label: "CGL Tier II 2026", categories: ["OBC", "SC"] },
  { id: 23, label: "RRB NTPC 2025", categories: ["OBC"] },
];
const noHistory = {
  status: "insufficient-attempts",
  attempts: 0,
  minimumAttempts: 3,
};

function renderComponent(category = "OBC") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <MemoryRouter future={ROUTER_FUTURE_FLAGS}>
      <QueryClientProvider client={client}>
        <ExamReadinessGauge category={category} userId={22} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("ExamReadinessGauge", () => {
  beforeEach(() => api.get.mockReset());

  it("compares only configured papers and hides forecast values when no attempts exist", async () => {
    api.get.mockImplementation(async (url) =>
      response(url?.endsWith("/priors") ? benchmarks : noHistory),
    );
    renderComponent();
    expect(await screen.findByText(/Completed: 0/)).toBeInTheDocument();
    expect(screen.queryByText(/qualifying probability/i)).toBeNull();
    expect(api.get).toHaveBeenCalledWith(
      expect.stringContaining("benchmarkId=12&category=OBC"),
    );
    fireEvent.change(screen.getByLabelText("Comparison paper"), {
      target: { value: "23" },
    });
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(
        expect.stringContaining("benchmarkId=23&category=OBC"),
      ),
    );
  });

  it("renders observed metrics and retains zero accuracy", async () => {
    api.get.mockImplementation(async (url) =>
      response(
        url?.endsWith("/priors")
          ? benchmarks
          : {
              status: "measured",
              averageScore: 0,
              totalMarks: 200,
              targetCutoff: 150,
              cutoffMargin: -150,
              accuracy: 0,
              attempts: 3,
            },
      ),
    );
    renderComponent(" sc ");
    expect(await screen.findByText("0 / 200")).toBeInTheDocument();
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getByText("Category: SC")).toBeInTheDocument();
  });

  it("does not default a missing category or request benchmarks", () => {
    renderComponent(null);
    expect(
      screen.getByText("Choose a category in your profile"),
    ).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });
});
