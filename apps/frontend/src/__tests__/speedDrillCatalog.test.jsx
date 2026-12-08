import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import SpeedDrillCatalog from "../pages/tests/components/SpeedDrillCatalog.jsx";
import { testsAPI } from "../shared/lib/testsAPI.js";

vi.mock("../shared/lib/testsAPI.js", () => ({
  testsAPI: { getByTag: vi.fn() },
}));

const renderCatalog = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <SpeedDrillCatalog />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("Published timed speed drills", () => {
  it("uses a real test and its timing through the existing instructions route", async () => {
    testsAPI.getByTag.mockResolvedValue({
      data: {
        data: [
          {
            id: "test-1",
            seriesId: "series-1",
            title: "Arithmetic Drill",
            duration: 6,
            totalQuestions: 20,
          },
          {
            id: "test-2",
            seriesId: "series-1",
            title: "Empty Shell",
            duration: 6,
            totalQuestions: 0,
          },
          {
            id: "test-3",
            seriesId: "series-1",
            title: "Coming Soon",
            duration: 6,
            totalQuestions: 20,
            isComingSoon: true,
          },
        ],
      },
    });
    renderCatalog();
    expect(
      await screen.findByRole("link", {
        name: /Arithmetic Drill.*20 questions.*6 min/,
      }),
    ).toHaveAttribute("href", "/test/series-1/test-1/instructions");
    expect(screen.queryByText("Empty Shell")).not.toBeInTheDocument();
    expect(screen.queryByText("Coming Soon")).not.toBeInTheDocument();
    expect(testsAPI.getByTag).toHaveBeenCalledWith("speed-drill", {
      limit: 12,
    });
  });

  it("does not fabricate a drill if none was published", async () => {
    testsAPI.getByTag.mockResolvedValue({ data: { data: [] } });
    renderCatalog();
    expect(
      await screen.findByText(/No timed speed drills have been published/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
