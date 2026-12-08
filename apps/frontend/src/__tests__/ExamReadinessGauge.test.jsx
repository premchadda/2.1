import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import ExamReadinessGauge from "../pages/dashboard/components/ExamReadinessGauge";
import { api } from "../shared/lib/dataService";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

vi.mock("../shared/lib/dataService", () => ({
  api: {
    get: vi.fn().mockResolvedValue({
      data: {
        success: true,
        data: {
          targetExam: "SSC CGL (Tier-1)",
          category: "UR",
          projectedScore: 166,
          maxMarks: 200,
          targetCutoff: 150,
          cutoffMargin: 16,
          qualifyingProbability: 0.793,
          predictedPercentile: 97.3,
          readinessScore: 90,
          readinessTier: "HIGH_PROBABILITY",
          highRoiRecommendations: [
            {
              topic: "Arithmetic Ratios & Percentage Dynamics",
              accuracy: 58,
              projectedLiftMarks: 4.5,
              recommendedStudyMinutes: 90,
            },
          ],
        },
      },
    }),
  },
}));

describe("ExamReadinessGauge Component", () => {
  let queryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    });
  });

  const renderComponent = (category = "OBC") =>
    render(
      <MemoryRouter future={ROUTER_FUTURE_FLAGS}>
        <QueryClientProvider client={queryClient}>
          <ExamReadinessGauge category={category} userId={22} />
        </QueryClientProvider>
      </MemoryRouter>,
    );

  it("renders gauge header, target cutoff comparison, and percentile", async () => {
    renderComponent();

    await waitFor(() => {
      expect(
        screen.getByText("Exam Readiness & Cutoff Predictor"),
      ).toBeDefined();
      expect(screen.getByText("Gaussian CDF")).toBeDefined();
      expect(screen.getByText("166")).toBeDefined();
      expect(screen.getByText("150 marks")).toBeDefined();
    });

    expect(screen.getByText("+16 marks")).toBeDefined();
    expect(screen.getByText("79%")).toBeDefined();
    expect(screen.getByText("97.3")).toBeDefined();
  });

  it("reads the saved category on a fresh render and does not default a missing category", async () => {
    const view = renderComponent(" sc ");
    await screen.findByText("Category: SC");
    expect(api.get).toHaveBeenCalledWith(
      expect.stringContaining("category=SC"),
    );
    view.unmount();

    vi.clearAllMocks();
    renderComponent(null);
    expect(screen.getByText("Choose a category in your profile")).toBeDefined();
    expect(api.get).not.toHaveBeenCalled();
    expect(screen.queryByText("Category: UR")).toBeNull();
  });

  it("renders high-ROI actionable topic lift recommendations", async () => {
    renderComponent();

    await waitFor(() => {
      expect(
        screen.getByText("Arithmetic Ratios & Percentage Dynamics"),
      ).toBeDefined();
      expect(screen.getByText("+4.5 marks lift")).toBeDefined();
    });
  });

  it("allows selecting different target exams", async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByDisplayValue("SSC CGL (Tier-1)")).toBeDefined();
    });

    const examSelect = screen.getByDisplayValue("SSC CGL (Tier-1)");
    fireEvent.change(examSelect, { target: { value: "sbi_po" } });

    expect(examSelect.value).toBe("sbi_po");
  });
});
