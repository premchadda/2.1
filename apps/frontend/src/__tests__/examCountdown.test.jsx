import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import ExamCountdown from "../pages/tests/components/ExamCountdown";

const mmss = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  const m = String(Math.floor(s / 60)).padStart(2, "0");
  const r = String(s % 60).padStart(2, "0");
  return `${m}:${r}`;
};

describe("ExamCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts down accurately without drifting and stops at 00:00", () => {
    const startMs = Date.now();
    render(
      <ExamCountdown
        endTimeMs={startMs + 65_000}
        isPaused={false}
        frozenRemainingSec={65}
        formatTime={mmss}
      />,
    );

    const value = screen.getByTestId("exam-countdown-value");
    expect(value).toHaveTextContent("01:05");
    // < 300s applies urgent red styling
    expect(value.parentElement.className).toContain("text-red-600");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(value).toHaveTextContent("01:04");

    // Simulate a throttled background tab jumping 34s forward
    act(() => {
      vi.setSystemTime(startMs + 35_000);
      vi.advanceTimersByTime(1000);
    });
    // Now Date.now() is startMs + 36_000 => 29s left
    expect(value).toHaveTextContent("00:29");

    // Advance past expiry and ensure it clamps at 00:00
    act(() => {
      vi.advanceTimersByTime(35_000);
    });
    expect(value).toHaveTextContent("00:00");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resynchronizes from the absolute deadline immediately on visibility recovery", () => {
    const startMs = Date.now();
    render(<ExamCountdown endTimeMs={startMs + 45_000} formatTime={mmss} />);
    expect(screen.getByTestId("exam-countdown-value")).toHaveTextContent(
      "00:45",
    );

    const state = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    try {
      act(() => {
        vi.setSystemTime(startMs + 43_500);
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(screen.getByTestId("exam-countdown-value")).toHaveTextContent(
        "00:02",
      );
      act(() => {
        vi.setSystemTime(startMs + 46_000);
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(screen.getByTestId("exam-countdown-value")).toHaveTextContent(
        "00:00",
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      state.mockRestore();
    }
  });

  it("freezes on pause and resumes accurately from a new deadline", () => {
    const startMs = Date.now();
    const { rerender } = render(
      <ExamCountdown
        endTimeMs={startMs + 400_000}
        isPaused={false}
        frozenRemainingSec={400}
        formatTime={mmss}
      />,
    );

    const value = screen.getByTestId("exam-countdown-value");
    expect(value).toHaveTextContent("06:40");
    expect(value.parentElement.className).toContain("text-indigo-700");

    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(value).toHaveTextContent("06:35");

    // Pause with frozen 395s
    rerender(
      <ExamCountdown
        endTimeMs={startMs + 400_000}
        isPaused={true}
        frozenRemainingSec={395}
        formatTime={mmss}
      />,
    );
    expect(value).toHaveTextContent("06:35");
    expect(vi.getTimerCount()).toBe(0);

    // Advance wall-clock 60s while paused: display must stay frozen
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(value).toHaveTextContent("06:35");

    // Resume anchored to a fresh deadline 395s from now
    const resumeEndMs = Date.now() + 395_000;
    rerender(
      <ExamCountdown
        endTimeMs={resumeEndMs}
        isPaused={false}
        frozenRemainingSec={395}
        formatTime={mmss}
      />,
    );
    expect(value).toHaveTextContent("06:35");

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(value).toHaveTextContent("06:33");
  });
});
