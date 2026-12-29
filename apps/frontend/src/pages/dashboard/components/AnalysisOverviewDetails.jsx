import {
  BarChart2,
  Clock,
  Layers,
  Moon,
  Sun,
  Sunrise,
  Sunset,
} from "lucide-react";

const number = (value) =>
  value != null && value !== "" && Number.isFinite(Number(value))
    ? Number(value)
    : null;

const pct = (value) => (number(value) === null ? "—" : `${Number(value)}%`);
const count = (value) =>
  number(value) === null ? "—" : Number(value).toLocaleString("en-IN");
const width = (value) => `${Math.max(0, Math.min(100, number(value) ?? 0))}%`;

function OverviewCard({ title, description, icon: Icon, children }) {
  return (
    <section className="min-w-0 rounded-2xl border border-gray-200/90 bg-white p-4 shadow-xs dark:border-gray-700/80 dark:bg-gray-800 sm:p-5">
      <div className="mb-4 flex items-center gap-2 border-b border-gray-100 pb-3 dark:border-gray-700">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40 dark:text-indigo-300">
          <Icon aria-hidden="true" className="h-4 w-4" />
        </div>
        <div>
          <h2 className="text-sm font-bold text-gray-900 dark:text-white">
            {title}
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {description}
          </p>
        </div>
      </div>
      {children}
    </section>
  );
}

const subjectColors = [
  ["bg-amber-500", "text-amber-700 dark:text-amber-400"],
  ["bg-cyan-500", "text-cyan-700 dark:text-cyan-400"],
  ["bg-indigo-500", "text-indigo-600 dark:text-indigo-400"],
  ["bg-emerald-500", "text-emerald-700 dark:text-emerald-400"],
];

export function SubjectLevelAnalysis({ subjects, getIcon, unavailable }) {
  return (
    <OverviewCard
      title="Subject-level analysis"
      description="Graded questions by academic subject, all time"
      icon={Layers}
    >
      {Array.isArray(subjects) && subjects.length > 0 ? (
        <ul className="space-y-4">
          {subjects.map((subject, index) => {
            const [barColor, textColor] =
              subjectColors[index % subjectColors.length];
            const seconds = number(subject.avgTimePerQuestion);
            const speed =
              seconds > 0
                ? (60 / seconds).toLocaleString("en-IN", {
                    maximumFractionDigits: 1,
                  })
                : null;
            return (
              <li key={subject.subjectId ?? subject.name}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className="text-lg">
                      {subject.icon || getIcon(subject.name)}
                    </span>
                    <span className="min-w-0 break-words text-sm font-bold text-gray-900 dark:text-white">
                      {subject.name}
                    </span>
                  </div>
                  <span
                    aria-label="Accuracy"
                    className={`shrink-0 text-lg font-bold ${textColor}`}
                  >
                    {pct(subject.accuracy)}
                  </span>
                </div>
                {number(subject.accuracy) !== null && (
                  <div
                    aria-hidden="true"
                    className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700"
                  >
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: width(subject.accuracy) }}
                    />
                  </div>
                )}
                <div className="mt-1.5 flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                  <span>
                    Answered:{" "}
                    <strong className="text-gray-700 dark:text-gray-300">
                      {count(subject.attempted)}
                    </strong>
                  </span>
                  <span>
                    Avg. speed:{" "}
                    <strong className="text-gray-700 dark:text-gray-300">
                      {speed === null ? "—" : `${speed} Q/min`}
                    </strong>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-5 text-center text-sm text-gray-500 dark:text-gray-400">
          {unavailable || !Array.isArray(subjects)
            ? "Subject performance is unavailable."
            : "No classified graded questions yet."}
        </p>
      )}
    </OverviewCard>
  );
}

const periods = [
  {
    id: "morning",
    label: "Morning",
    hours: "4am–10am",
    icon: Sunrise,
    color: "text-emerald-700 dark:text-emerald-400",
    bar: "bg-emerald-500",
    bg: "bg-emerald-50 dark:bg-emerald-950/30",
  },
  {
    id: "afternoon",
    label: "Afternoon",
    hours: "10am–4pm",
    icon: Sun,
    color: "text-sky-700 dark:text-sky-400",
    bar: "bg-sky-500",
    bg: "bg-sky-50 dark:bg-sky-950/30",
  },
  {
    id: "evening",
    label: "Evening",
    hours: "4pm–10pm",
    icon: Sunset,
    color: "text-indigo-700 dark:text-indigo-400",
    bar: "bg-indigo-500",
    bg: "bg-indigo-50 dark:bg-indigo-950/30",
  },
  {
    id: "night",
    label: "Night",
    hours: "10pm–4am",
    icon: Moon,
    color: "text-rose-700 dark:text-rose-400",
    bar: "bg-rose-500",
    bg: "bg-rose-50 dark:bg-rose-950/30",
  },
];

export function DailyFocusClock({ overview }) {
  const buckets = Array.isArray(overview?.focusBuckets)
    ? overview.focusBuckets
    : null;
  const max = Math.max(
    1,
    ...(buckets || []).map((bucket) => number(bucket.attempts) ?? 0),
  );
  return (
    <OverviewCard
      title="Daily Focus Clock"
      description="When you submitted completed tests · all time, IST"
      icon={Clock}
    >
      {buckets ? (
        <>
          <ul className="space-y-4">
            {periods.map(({ id, label, hours, icon: Icon, color, bar, bg }) => {
              const bucket = buckets.find((row) => row.id === id);
              return (
                <li
                  key={id}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3rem] items-center gap-2 sm:gap-4"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${color} ${bg}`}
                    >
                      <Icon aria-hidden="true" className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900 dark:text-white sm:text-sm">
                        {label}
                      </p>
                      <p className="text-[10px] text-gray-500 dark:text-gray-400">
                        {hours}
                      </p>
                    </div>
                  </div>
                  <div className="min-w-0 text-right">
                    <p className="break-words text-xs font-bold text-gray-800 dark:text-gray-100">
                      {count(bucket?.attempts)} tests
                    </p>
                    {number(bucket?.attempts) !== null && (
                      <div
                        aria-hidden="true"
                        className="mt-1 h-1.5 rounded-full bg-gray-100 dark:bg-gray-700"
                      >
                        <div
                          className={`h-full rounded-full ${bar}`}
                          style={{
                            width: width((bucket.attempts / max) * 100),
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <p className={`text-xs font-bold ${color}`}>
                      {pct(bucket?.accuracy)}
                    </p>
                    <p className="text-[10px] text-gray-500 dark:text-gray-400">
                      Accuracy
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          {overview.undatedAttempts > 0 && (
            <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">
              {count(overview.undatedAttempts)} completed{" "}
              {overview.undatedAttempts === 1 ? "test has" : "tests have"} no
              recorded submission time and are excluded here.
            </p>
          )}
          {buckets.some(
            (bucket) => bucket.answeredAttempts < bucket.attempts,
          ) && (
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Accuracy uses tests with recorded answer counts.
            </p>
          )}
        </>
      ) : (
        <p className="py-5 text-center text-sm text-gray-500 dark:text-gray-400">
          Submission time patterns are unavailable.
        </p>
      )}
    </OverviewCard>
  );
}

function weekSummary(days) {
  let correct = 0;
  let wrong = 0;
  let scoredAttempts = 0;
  let scoreSum = 0;
  for (const day of days) {
    if (number(day.correct) !== null && number(day.wrong) !== null) {
      correct += Number(day.correct);
      wrong += Number(day.wrong);
    }
    if (number(day.scorePercent) !== null && number(day.scoredAttempts) > 0) {
      scoredAttempts += Number(day.scoredAttempts);
      scoreSum += Number(day.scorePercent) * Number(day.scoredAttempts);
    }
  }
  return {
    accuracy:
      correct + wrong > 0
        ? Math.round((correct / (correct + wrong)) * 1000) / 10
        : null,
    score:
      scoredAttempts > 0
        ? Math.round((scoreSum / scoredAttempts) * 10) / 10
        : null,
  };
}

export function WeeklyProgress({ days }) {
  const weeks =
    Array.isArray(days) && days.length >= 28
      ? Array.from({ length: 4 }, (_, index) =>
          weekSummary(
            days.slice(
              days.length - 28 + index * 7,
              days.length - 21 + index * 7,
            ),
          ),
        )
      : null;
  return (
    <OverviewCard
      title="Weekly progress"
      description="Four rolling 7-day periods · recorded tests"
      icon={BarChart2}
    >
      {weeks?.some((week) => week.accuracy !== null || week.score !== null) ? (
        <>
          <div className="mb-3 flex flex-wrap gap-3 text-xs font-medium text-gray-600 dark:text-gray-300">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500" /> Avg.
              score
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />{" "}
              Accuracy
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {weeks.map((week, index) => (
              <div key={index} className="min-w-0 text-center">
                <div
                  aria-hidden="true"
                  className="flex h-20 items-end justify-center gap-1 border-b border-gray-200 dark:border-gray-600"
                >
                  {[
                    ["score", "bg-indigo-500"],
                    ["accuracy", "bg-emerald-500"],
                  ].map(([metric, color]) => (
                    <div
                      key={metric}
                      className={`w-5 max-w-[30%] rounded-t-sm ${week[metric] === null ? "bg-gray-100 dark:bg-gray-700" : color}`}
                      style={{
                        height:
                          week[metric] === null ? "2px" : width(week[metric]),
                      }}
                    />
                  ))}
                </div>
                <p className="mt-1 text-[10px] font-bold text-gray-600 dark:text-gray-300">
                  {index === 3 ? "Week 1 (Now)" : `Week ${4 - index}`}
                </p>
                <p className="text-[10px] text-indigo-600 dark:text-indigo-400">
                  <span className="sr-only">Avg. score: </span>
                  {pct(week.score)}
                </p>
                <p className="text-[10px] text-emerald-700 dark:text-emerald-400">
                  <span className="sr-only">Accuracy: </span>
                  {pct(week.accuracy)}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-gray-500 dark:text-gray-400">
            Negative scores are shown numerically; bars use a 0–100% scale.
          </p>
        </>
      ) : (
        <p className="py-5 text-center text-sm text-gray-500 dark:text-gray-400">
          {weeks
            ? "No scored or answered tests in the last four weeks."
            : "Weekly progress is unavailable."}
        </p>
      )}
    </OverviewCard>
  );
}
