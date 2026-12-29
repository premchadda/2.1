import { useState } from "react";
import {
  ClipboardCheck,
  Target,
  Clock,
  CheckCircle,
  TrendingUp,
} from "lucide-react";

const metrics = {
  attempts: {
    label: "Attempts",
    icon: ClipboardCheck,
    color: "text-cyan-700 dark:text-cyan-400",
    active: "bg-cyan-700 text-white",
    detail: "Completed tests, including retakes.",
  },
  accuracy: {
    label: "Accuracy",
    icon: Target,
    color: "text-emerald-700 dark:text-emerald-400",
    active: "bg-emerald-700 text-white",
    detail: "Correct answers divided by all recorded answered questions.",
  },
  timeSeconds: {
    label: "Time Spent",
    icon: Clock,
    color: "text-indigo-600 dark:text-indigo-400",
    active: "bg-indigo-600 text-white",
    detail: "Recorded test duration, grouped by submission day.",
  },
  questions: {
    label: "Questions",
    icon: CheckCircle,
    color: "text-amber-700 dark:text-amber-400",
    active: "bg-amber-700 text-white",
    detail: "Answered questions (correct or wrong), excluding skips.",
  },
  scorePercent: {
    label: "Score",
    icon: TrendingUp,
    color: "text-violet-700 dark:text-violet-400",
    active: "bg-violet-700 text-white",
    detail: "Average percentage of available marks per scored attempt.",
  },
};

const dateLabel = (day) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  });

const number = (value) =>
  value != null && value !== "" && Number.isFinite(Number(value))
    ? Number(value)
    : null;

export const formatTestDuration = (value) => {
  if (number(value) === null) return "—";
  const minutes = Math.floor(value / 60);
  const hours = Math.floor(minutes / 60);
  if (hours) return `${hours}h ${minutes % 60}m`;
  if (minutes) return `${minutes}m ${Math.floor(value % 60)}s`;
  return `${Math.floor(value)}s`;
};

const display = (key, value) => {
  const numeric = number(value);
  if (numeric === null) return "Not recorded";
  if (key === "scorePercent" || key === "accuracy") return `${numeric}%`;
  if (key === "timeSeconds") return formatTestDuration(numeric);
  return numeric.toLocaleString("en-IN");
};

const recorded = (key, day) => {
  if (key === "timeSeconds") return day.timedAttempts;
  if (key === "scorePercent") return day.scoredAttempts;
  if (key === "accuracy" || key === "questions") return day.answeredAttempts;
  return day.attempts;
};

function DailyLine({ days, metric }) {
  const values = days.map((day) => number(day[metric]));
  const valid = values.filter((value) => value !== null);
  const min = Math.min(0, ...valid);
  const max = Math.max(
    metric === "scorePercent" || metric === "accuracy" ? 100 : 1,
    ...valid,
  );
  const left = 40;
  const right = 340;
  const top = 17;
  const bottom = 114;
  const x = (index) =>
    left + ((right - left) * index) / Math.max(days.length - 1, 1);
  const y = (value) => top + ((bottom - top) * (max - value)) / (max - min);
  const midpoint =
    metric === "timeSeconds" || metric === "attempts" || metric === "questions"
      ? Math.round((min + max) / 2)
      : (min + max) / 2;
  const ticks = [...new Set([min, midpoint, max])];
  const segments = [];
  let segment = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (segment.length) segments.push(segment);
      segment = [];
    } else {
      segment.push({ index, value });
    }
  });
  if (segment.length) segments.push(segment);
  const labelStep = Math.max(1, Math.ceil(days.length / 6));
  const axisLabel = (value) =>
    metric === "timeSeconds"
      ? value >= 3600
        ? `${Math.round((value / 3600) * 10) / 10}h`
        : value >= 60
          ? `${Math.round(value / 60)}m`
          : `${Math.round(value)}s`
      : metric === "accuracy" || metric === "scorePercent"
        ? `${Math.round(value * 10) / 10}%`
        : Math.round(value).toLocaleString("en-IN");

  return (
    <svg
      viewBox="0 0 360 144"
      className={`block h-auto w-full ${metrics[metric].color}`}
      role="img"
      aria-label={`Daily ${metrics[metric].label}. Exact values are in Show daily values.`}
    >
      {ticks.map((value) => (
        <g key={value}>
          <line
            x1={left}
            x2={right}
            y1={y(value)}
            y2={y(value)}
            stroke="currentColor"
            opacity="0.15"
            strokeDasharray="3 4"
          />
          <text
            x={left - 5}
            y={y(value) + 3}
            fill="currentColor"
            opacity="0.8"
            fontSize="9"
            textAnchor="end"
          >
            {axisLabel(value)}
          </text>
        </g>
      ))}
      {segments.map((points) => {
        const coords = points
          .map(({ index, value }) => `${x(index)},${y(value)}`)
          .join(" ");
        return (
          <g key={points[0].index}>
            {points.length > 1 && (
              <>
                <polygon
                  points={`${x(points[0].index)},${y(0)} ${coords} ${x(points.at(-1).index)},${y(0)}`}
                  fill="currentColor"
                  opacity="0.07"
                />
                <polyline
                  points={coords}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            )}
            {points.map(({ index, value }) => (
              <g key={days[index].date}>
                <circle
                  cx={x(index)}
                  cy={y(value)}
                  r={days.length <= 7 ? 3.1 : 2.2}
                  fill="currentColor"
                  stroke="white"
                  strokeWidth="0.6"
                >
                  <title>{`${dateLabel(days[index].date)}: ${display(metric, value)}`}</title>
                </circle>
                {days.length <= 7 && value !== 0 && (
                  <text
                    x={x(index)}
                    y={y(value) - 6}
                    fontSize="9"
                    fill="currentColor"
                    textAnchor={
                      index === days.length - 1
                        ? "end"
                        : index === 0
                          ? "start"
                          : "middle"
                    }
                  >
                    {axisLabel(value)}
                  </text>
                )}
              </g>
            ))}
          </g>
        );
      })}
      {days.map((day, index) => {
        if (
          index !== days.length - 1 &&
          (index % labelStep !== 0 || days.length - 1 - index < labelStep)
        )
          return null;
        return (
          <text
            key={day.date}
            x={x(index)}
            y={133}
            fontSize="9"
            fontWeight="500"
            fill="currentColor"
            textAnchor={
              index === 0
                ? "start"
                : index === days.length - 1
                  ? "end"
                  : "middle"
            }
          >
            {dateLabel(day.date)}
          </text>
        );
      })}
    </svg>
  );
}

function PreparationSummary({ overview, totalTests }) {
  const total = number(overview?.totalAttempts ?? totalTests);
  const average = number(overview?.averageScorePercent);
  const duration = number(overview?.totalTimeSeconds);
  const cards = [
    {
      label: "Avg. score",
      value: average === null ? "—" : `${average}%`,
      detail: "Available marks",
      partial:
        overview?.scoredAttempts > 0 && overview.scoredAttempts < total
          ? `${overview.scoredAttempts} of ${total} recorded`
          : null,
      color: "text-emerald-700 dark:text-emerald-400",
    },
    {
      label: "Your tests",
      value: total === null ? "—" : total.toLocaleString("en-IN"),
      detail: "Completed",
      color: "text-cyan-700 dark:text-cyan-400",
    },
    {
      label: "Test time",
      value: formatTestDuration(duration),
      detail: "Test duration only",
      partial:
        overview?.timedAttempts > 0 && overview.timedAttempts < total
          ? `${overview.timedAttempts} of ${total} recorded`
          : null,
      color: "text-indigo-600 dark:text-indigo-400",
    },
  ];
  return (
    <dl
      aria-label="All-time preparation summary"
      className="mt-3 grid grid-cols-3 divide-x divide-gray-100 border-t border-gray-100 pt-3 dark:divide-gray-700 dark:border-gray-700"
    >
      {cards.map(({ label, value, detail, partial, color }) => (
        <div
          key={label}
          className="min-w-0 space-y-0.5 px-1.5 text-center sm:px-3"
        >
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            {label}
          </dt>
          <dd
            className={`break-words text-lg font-bold leading-tight sm:text-xl ${color}`}
          >
            {value}
          </dd>
          <dd className="text-[10px] leading-snug text-gray-500 dark:text-gray-400">
            {partial || detail}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function DailyActivityChart({ days, overview, totalTests }) {
  const [metric, setMetric] = useState("attempts");
  const [range, setRange] = useState(7);
  const series = Array.isArray(days) ? days.slice(-range) : [];
  const hasActivity = series.some((day) => day.attempts > 0);
  const hasValues = series.some(
    (day) => day.attempts > 0 && number(day[metric]) !== null,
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
            className="h-8 w-8 shrink-0 rounded-lg bg-indigo-50 p-1.5 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300"
          />
          <div>
            <h2 className="text-sm font-bold text-gray-900 dark:text-white">
              Your Preparation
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
        className="mb-3 flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap"
      >
        {Object.entries(metrics).map(([key, { label, icon: Icon, active }]) => (
          <button
            type="button"
            key={key}
            aria-pressed={metric === key}
            onClick={() => setMetric(key)}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${metric === key ? active : "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200"}`}
          >
            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>
      <p className="mb-1 text-xs text-gray-600 dark:text-gray-400">
        {metrics[metric].detail}
      </p>
      {hasValues ? (
        <DailyLine days={series} metric={metric} />
      ) : (
        <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
          {!series.length
            ? "Daily activity is unavailable."
            : !hasActivity
              ? "No completed attempts in this period."
              : `No ${metrics[metric].label.toLowerCase()} recorded in this period.`}
        </p>
      )}
      {hasActivity && (
        <details className="mt-1 text-xs text-gray-700 dark:text-gray-200">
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
              {series.map((day) => (
                <tr
                  key={day.date}
                  className="border-t border-gray-100 dark:border-gray-700"
                >
                  <th scope="row" className="py-1 font-normal">
                    {dateLabel(day.date)}
                  </th>
                  <td className="py-1">
                    {day.attempts === 0 &&
                    (metric === "scorePercent" || metric === "accuracy")
                      ? "No attempts"
                      : display(metric, day[metric])}
                    {recorded(metric, day) > 0 &&
                      recorded(metric, day) < day.attempts && (
                        <span className="block text-gray-500 dark:text-gray-400">
                          {recorded(metric, day)} of {day.attempts} attempts
                          recorded
                        </span>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <PreparationSummary overview={overview} totalTests={totalTests} />
    </section>
  );
}
