import { useState } from "react";
import { TrendingUp } from "lucide-react";

const metrics = {
  scorePercent: {
    label: "Score",
    detail: "Average percentage of available marks per scored attempt.",
  },
  attempts: {
    label: "Attempts",
    detail: "Completed test submissions, including retakes.",
  },
  questions: {
    label: "Questions",
    detail:
      "Questions answered correctly or incorrectly. Skipped questions are excluded.",
  },
  timeSeconds: {
    label: "Time Spent",
    detail:
      "Recorded test duration, grouped by submission day. This does not include study or video time.",
  },
};

const dateLabel = (day) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  });

const display = (key, value) => {
  if (value == null) return "Not recorded";
  if (key === "scorePercent") return `${value}%`;
  if (key === "timeSeconds") {
    const mins = Math.floor(value / 60);
    const hours = Math.floor(mins / 60);
    if (hours) return `${hours}h ${mins % 60}m`;
    if (mins) return `${mins}m ${Math.floor(value % 60)}s`;
    return `${Math.floor(value)}s`;
  }
  return value.toLocaleString("en-IN");
};

const recorded = (key, day) =>
  key === "timeSeconds"
    ? day.timedAttempts
    : key === "scorePercent"
      ? day.scoredAttempts
      : day.attempts;

function DailyBars({ days, metric }) {
  const points = days.map((day) => day[metric]);
  const min = Math.min(0, ...points.filter((point) => point != null));
  const max = Math.max(
    metric === "scorePercent" ? 100 : 1,
    ...points.filter((point) => point != null),
  );
  const y = (value) => 5 + (86 * (max - value)) / (max - min);
  const barStep = 300 / days.length;
  return (
    <>
      <svg
        viewBox="0 0 300 96"
        preserveAspectRatio="none"
        className="h-28 w-full text-indigo-500 dark:text-indigo-400"
        role="img"
        aria-label={`Daily ${metrics[metric].label}. Exact values are in Show daily values.`}
      >
        <line
          x1="0"
          x2="300"
          y1={y(0)}
          y2={y(0)}
          stroke="currentColor"
          opacity="0.3"
        />
        {days.map((day, index) => {
          const value = day[metric];
          if (value == null) return null;
          return (
            <rect
              key={day.date}
              x={(index + 0.15) * barStep}
              width={barStep * 0.7}
              y={Math.min(y(0), y(value)) - (value === 0 ? 1 : 0)}
              height={Math.max(1, Math.abs(y(0) - y(value)))}
              rx="1"
              fill="currentColor"
              opacity={value === 0 ? 0.28 : 1}
            >
              <title>{`${dateLabel(day.date)}: ${display(metric, value)}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="flex justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
        <span>{dateLabel(days[0].date)}</span>
        <span>{dateLabel(days[days.length - 1].date)}</span>
      </div>
    </>
  );
}

export default function DailyActivityChart({ days }) {
  const [metric, setMetric] = useState("scorePercent");
  const [range, setRange] = useState(7);
  const series = Array.isArray(days) ? days.slice(-range) : [];
  const hasActivity = series.some((day) => day.attempts > 0);
  const hasValues = series.some(
    (day) => day.attempts > 0 && day[metric] != null,
  );

  return (
    <section
      aria-label="Test activity"
      className="min-w-0 rounded-2xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-700 dark:bg-gray-800 sm:p-5 lg:col-span-2"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3 dark:border-gray-700">
        <div className="flex min-w-0 items-center gap-2">
          <TrendingUp
            aria-hidden="true"
            className="h-7 w-7 shrink-0 rounded-md bg-indigo-50 p-1.5 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300"
          />
          <div>
            <h2 className="text-sm font-bold text-gray-900 dark:text-white">
              {metric === "scorePercent"
                ? "Score Trajectory"
                : "Daily Test Activity"}
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              By submission day · IST
            </p>
          </div>
        </div>
        <select
          aria-label="Activity date range"
          value={range}
          onChange={(event) => setRange(Number(event.target.value))}
          className="min-h-10 rounded-lg border border-gray-200 bg-white px-2 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
        >
          <option value={7}>Last 7 days</option>
          <option value={14}>Last 14 days</option>
          <option value={30}>Last 30 days</option>
        </select>
      </div>
      <div
        role="group"
        aria-label="Activity metric"
        className="mb-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4"
      >
        {Object.entries(metrics).map(([key, { label }]) => (
          <button
            type="button"
            key={key}
            aria-pressed={metric === key}
            onClick={() => setMetric(key)}
            className={`min-h-11 min-w-0 rounded-lg px-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${metric === key ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mb-2 text-xs text-gray-600 dark:text-gray-400">
        {metrics[metric].detail}
      </p>
      {hasValues ? (
        <DailyBars days={series} metric={metric} />
      ) : (
        <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">
          {!series.length
            ? "Daily activity is unavailable."
            : !hasActivity
              ? "No completed attempts in this period."
              : `No ${metrics[metric].label.toLowerCase()} recorded in this period.`}
        </p>
      )}
      {hasActivity && (
        <details className="mt-3 border-t border-gray-100 pt-2 text-xs text-gray-700 dark:border-gray-700 dark:text-gray-200">
          <summary className="min-h-8 cursor-pointer font-semibold">
            Show daily values
          </summary>
          <table className="w-full text-left">
            <thead>
              <tr>
                <th scope="col" className="py-1">
                  Date
                </th>
                <th scope="col" className="py-1">
                  {metrics[metric].label}
                </th>
              </tr>
            </thead>
            <tbody>
              {series.map((day) => {
                const measured = recorded(metric, day);
                return (
                  <tr
                    key={day.date}
                    className="border-t border-gray-100 dark:border-gray-700"
                  >
                    <th scope="row" className="py-1 font-normal">
                      {dateLabel(day.date)}
                    </th>
                    <td className="py-1">
                      {day.attempts === 0 && metric === "scorePercent"
                        ? "No attempts"
                        : display(metric, day[metric])}
                      {measured > 0 && measured < day.attempts && (
                        <span className="block text-gray-500 dark:text-gray-400">
                          {measured} of {day.attempts} attempts recorded
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
