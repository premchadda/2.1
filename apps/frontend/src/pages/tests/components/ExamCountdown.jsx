import { memo, useEffect, useState } from "react";
import PropTypes from "prop-types";

function computeRemainingSec(endTimeMs, isPaused, frozenRemainingSec) {
  if (isPaused) {
    return Math.max(0, Math.ceil(frozenRemainingSec ?? 0));
  }
  if (typeof endTimeMs === "number" && Number.isFinite(endTimeMs)) {
    return Math.max(0, Math.ceil((endTimeMs - Date.now()) / 1000));
  }
  return Math.max(0, Math.ceil(frozenRemainingSec ?? 0));
}

const ExamCountdown = memo(function ExamCountdown({
  endTimeMs = null,
  isPaused = false,
  frozenRemainingSec = 0,
  formatTime,
  className = "",
  children = null,
}) {
  const [remainingSec, setRemainingSec] = useState(() =>
    computeRemainingSec(endTimeMs, isPaused, frozenRemainingSec),
  );

  useEffect(() => {
    const initial = computeRemainingSec(
      endTimeMs,
      isPaused,
      frozenRemainingSec,
    );
    setRemainingSec(initial);

    if (
      isPaused ||
      typeof endTimeMs !== "number" ||
      !Number.isFinite(endTimeMs) ||
      initial <= 0
    ) {
      return undefined;
    }

    const tick = () => {
      const next = computeRemainingSec(endTimeMs, false, frozenRemainingSec);
      setRemainingSec(next);
      if (next <= 0) {
        clearInterval(intervalId);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        tick();
      }
    };

    const intervalId = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [endTimeMs, isPaused, frozenRemainingSec]);

  const urgent = remainingSec < 300;
  const formatted = formatTime
    ? formatTime(remainingSec)
    : String(remainingSec);

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg border font-mono font-bold text-xs sm:text-sm transition-colors shadow-2xs ${
        urgent
          ? "bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 animate-pulse"
          : "bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300"
      } ${className}`}
    >
      {children}
      <span
        data-testid="exam-countdown-value"
        className="tabular-nums tracking-tight font-mono"
      >
        {formatted}
      </span>
    </div>
  );
});

ExamCountdown.propTypes = {
  endTimeMs: PropTypes.number,
  isPaused: PropTypes.bool,
  frozenRemainingSec: PropTypes.number,
  formatTime: PropTypes.func.isRequired,
  className: PropTypes.string,
  children: PropTypes.node,
};

export default ExamCountdown;
