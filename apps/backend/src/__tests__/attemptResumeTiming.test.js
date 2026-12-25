import { describe, expect, it } from "@jest/globals";
import { computeAttemptResumeTiming } from "../modules/attempts/attemptResumeTiming.js";

const started = Date.parse("2026-01-01T00:00:00Z");
const paused = started + 600_000;
const row = {
  status: "paused",
  duration: 60,
  started_at: new Date(started),
  paused_at: new Date(paused),
  remaining_time_seconds: 3000,
};

describe("authoritative resume timing", () => {
  it("freezes the timer while within the pause budget", () => {
    const timing = computeAttemptResumeTiming(row, {}, paused + 60_000);
    expect(timing.pauseDuration).toBe(60);
    expect(timing.nextMeta.pausedSeconds).toBe(60);
    expect(timing.remainingTime).toBe(3000);
  });
  it("charges all excess pause beyond the cumulative allowance", () => {
    const timing = computeAttemptResumeTiming(row, {}, paused + 1_200_000);
    expect(timing.pauseDuration).toBe(900);
    expect(timing.nextMeta.cumulativePauseDuration).toBe(900);
    expect(timing.remainingTime).toBe(2700);
  });
  it("honors previously consumed allowance and a lower saved remaining time", () => {
    const timing = computeAttemptResumeTiming(
      { ...row, remaining_time_seconds: 100 },
      { pausedSeconds: 850, sectionStarts: { sec: row.started_at } },
      paused + 90_000,
    );
    expect(timing.pauseDuration).toBe(50);
    expect(timing.remainingTime).toBe(60);
    expect(timing.nextMeta.sectionStarts.sec).toEqual(row.started_at);
  });
  it("charges over-budget pause even when a legacy row lacks duration/start", () => {
    const timing = computeAttemptResumeTiming(
      {
        status: "paused",
        paused_at: row.paused_at,
        remaining_time_seconds: 500,
      },
      {},
      paused + 1_200_000,
    );
    expect(timing.remainingTime).toBe(200);
  });
  it("never grants another pause on repeated resume, or returns negative time", () => {
    const timing = computeAttemptResumeTiming(
      { ...row, status: "in_progress", remaining_time_seconds: 0 },
      { pausedSeconds: 900 },
      paused + 10_000_000,
    );
    expect(timing.pauseDuration).toBe(0);
    expect(timing.remainingTime).toBe(0);
  });
});
