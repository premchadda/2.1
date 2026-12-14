import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight, ArrowUp, TrendingUp } from "lucide-react";

export const dashboardFrameClass =
  "min-w-0 space-y-3.5 p-3 sm:space-y-5 sm:p-4";
export const dashboardPanelClass =
  "min-w-0 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-xs dark:border-gray-800 dark:bg-gray-900 sm:p-4 md:p-5";

export function DashboardMetricCard({ card, animate = false }) {
  const { title, value, icon: Icon, color, trend, link, detail } = card;
  const TrendIcon = String(trend).trim().startsWith("-") ? ArrowDown : ArrowUp;
  return (
    <Link
      to={link}
      className="group flex min-w-0 flex-col justify-between rounded-2xl border border-gray-100 bg-white p-2.5 shadow-xs transition-colors hover:border-indigo-300 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-gray-800 dark:bg-gray-900 dark:hover:border-indigo-700 sm:p-3"
    >
      <div className="mb-1.5 flex items-start justify-between gap-1.5">
        <p className="min-w-0 text-[10px] font-extrabold uppercase tracking-wider text-gray-500 [overflow-wrap:anywhere] dark:text-gray-400">
          {title}
        </p>
        <div
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-xl border shadow-xs motion-safe:transition-transform motion-safe:group-hover:scale-110 sm:h-7 sm:w-7 ${color}`}
        >
          <Icon aria-hidden="true" className="h-3.5 w-3.5" />
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-2 gap-y-1">
        <p
          key={animate ? value : undefined}
          className={`text-start text-sm font-black leading-tight tabular-nums text-gray-900 [overflow-wrap:anywhere] dark:text-white sm:text-base md:text-lg ${animate ? "editorial-value-change" : ""}`}
        >
          {value}
        </p>
        {Boolean(trend) && (
          <span
            className={`flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[9px] font-extrabold leading-none ${
              TrendIcon === ArrowDown
                ? "bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400"
                : "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400"
            }`}
          >
            <TrendIcon
              aria-hidden="true"
              className="mr-0.5 h-2.5 w-2.5 shrink-0"
            />
            {trend}
          </span>
        )}
      </div>
      {detail && (
        <p className="mt-1.5 text-xs text-gray-600 dark:text-gray-400">
          {detail}
        </p>
      )}
    </Link>
  );
}

export function DashboardReportLinks({ title, entries }) {
  if (!entries.length) return null;
  return (
    <section
      aria-label={title}
      className="rounded-2xl border border-gray-100 bg-white p-3.5 dark:border-gray-800 dark:bg-gray-900 sm:p-4"
    >
      <h2 className="mb-2 text-sm font-extrabold">{title}</h2>
      <div className="flex flex-wrap gap-2">
        {entries.map(({ path, name, detail }) => (
          <Link
            key={path}
            to={path}
            title={detail}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-indigo-50 px-3 text-xs font-bold text-indigo-700 hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-indigo-950 dark:text-indigo-300"
          >
            {name}
            <ArrowRight aria-hidden="true" className="h-3 w-3 shrink-0" />
          </Link>
        ))}
      </div>
    </section>
  );
}

export function DashboardQuickActions({
  entries,
  label,
  subtitle = "Fast Admin Workflows",
}) {
  if (!entries.length) return null;
  return (
    <section aria-label={label} className={dashboardPanelClass}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-extrabold text-gray-900 dark:text-white sm:text-base">
          <TrendingUp
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-indigo-500"
          />
          Quick Actions &amp; Shortcuts
        </h2>
        <span className="hidden text-[11px] font-bold text-gray-500 dark:text-gray-400 sm:inline">
          {subtitle}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-2.5 lg:grid-cols-6">
        {entries.map(
          ({
            title,
            icon: Icon,
            link,
            onClick,
            detail,
            cardBg,
            iconBg,
            textColor,
          }) => {
            const Tile = link ? Link : "button";
            const props = link ? { to: link } : { type: "button", onClick };
            return (
              <Tile
                key={title}
                {...props}
                title={detail}
                className={`group flex min-w-0 flex-col items-center justify-center rounded-2xl border p-2.5 text-center transition-colors hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 sm:p-3 ${cardBg}`}
              >
                <span
                  className={`mb-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl shadow-xs motion-safe:transition-transform motion-safe:group-hover:scale-110 sm:h-9 sm:w-9 ${iconBg}`}
                >
                  <Icon aria-hidden="true" className="h-4 w-4" />
                </span>
                <span
                  className={`w-full text-center text-[10px] font-extrabold [overflow-wrap:anywhere] sm:text-xs ${textColor}`}
                >
                  {title}
                </span>
              </Tile>
            );
          },
        )}
      </div>
    </section>
  );
}
