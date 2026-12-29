import { render, screen, within, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import DailyActivityChart from "../pages/dashboard/components/ScoreSparkline";

const days = Array.from({ length: 14 }, (_, index) => ({
  date: `2026-12-${String(index + 1).padStart(2, "0")}`,
  attempts: index === 0 || index === 13 ? 2 : 0,
  scorePercent: index === 0 || index === 13 ? 40 : null,
  scoredAttempts: index === 0 || index === 13 ? 2 : 0,
  accuracy: index === 0 || index === 13 ? 75 : null,
  answeredAttempts: index === 0 || index === 13 ? 2 : 0,
  questions: index === 0 || index === 13 ? 12 : 0,
  timeSeconds: index === 0 || index === 13 ? 120 : 0,
  timedAttempts: index === 0 || index === 13 ? 1 : 0,
}));

describe("Daily Activity in Analysis", () => {
  it("changes metric and range in place and exposes precise daily values", () => {
    render(<DailyActivityChart days={days} />);
    expect(
      screen.getByRole("heading", { name: "Your Preparation" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Attempts" }));
    expect(
      screen.getByRole("button", { name: "Attempts", pressed: true }),
    ).toBeVisible();
    fireEvent.click(screen.getByText("Show daily values"));
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(8);
    fireEvent.change(
      screen.getByRole("combobox", { name: "Activity date range" }),
      { target: { value: "14" } },
    );
    expect(within(table).getAllByRole("row")).toHaveLength(15);
    fireEvent.click(screen.getByRole("button", { name: "Accuracy" }));
    expect(within(table).getAllByText("75%")).toHaveLength(2);
    expect(
      screen.getByRole("img", { name: /Daily Accuracy/ }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Questions" }));
    expect(within(table).getAllByText("12")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Time Spent" }));
    expect(within(table).getAllByText("2m 0s", { exact: false })).toHaveLength(
      2,
    );
    expect(within(table).getAllByText("1 of 2 attempts recorded")).toHaveLength(
      2,
    );
  });

  it("uses the all-time summary rather than a 7-day subset and discloses partial coverage", () => {
    render(
      <DailyActivityChart
        days={days}
        totalTests={999}
        overview={{
          totalAttempts: 1012,
          averageScorePercent: -5,
          scoredAttempts: 1000,
          totalTimeSeconds: 3660,
          timedAttempts: 1011,
        }}
      />,
    );
    expect(screen.getByText("1,012")).toBeVisible();
    expect(screen.queryByText("999")).not.toBeInTheDocument();
    expect(screen.getByText("-5%")).toBeVisible();
    expect(screen.getByText("1h 1m")).toBeVisible();
    expect(screen.getByText("1000 of 1012 recorded")).toBeVisible();
    expect(screen.getByText("1011 of 1012 recorded")).toBeVisible();
  });

  it("does not claim zero attempts when the analytics response had no daily data", () => {
    render(<DailyActivityChart />);
    expect(screen.getByText("Daily activity is unavailable.")).toBeVisible();
    expect(
      screen.queryByText("No completed attempts in this period."),
    ).not.toBeInTheDocument();
  });
});
