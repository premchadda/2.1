import { Ellipsis } from "lucide-react";
import { Link } from "react-router-dom";

const shortcutClass = (active) =>
  `relative flex min-h-11 flex-1 flex-col items-center justify-center rounded-xl px-0.5 py-1 min-w-0 sm:px-1.5 transition-colors tap-feedback ${
    active
      ? "bg-indigo-50/80 font-bold text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400"
      : "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
  }`;

export default function AdminBottomNav({
  currentPageId,
  links,
  onMore,
  moreOpen,
}) {
  return (
    <nav
      aria-label="Mobile workspace shortcuts"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 pointer-events-none pb-2 sm:pb-3"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 8px) + 4px)" }}
    >
      <div className="pointer-events-auto relative flex items-center justify-around gap-0.5 px-0.5 py-1 mx-1.5 sm:mx-3 bg-white/95 dark:bg-gray-900/95 rounded-2xl shadow-lg shadow-black/10 border border-gray-200/90 dark:border-gray-800 backdrop-blur-md transition-all">
        {links.map(({ id, icon: Icon, label, path, activeIds }) => {
          const active = activeIds.includes(currentPageId);
          return (
            <Link
              key={id}
              to={path}
              aria-current={active ? "page" : undefined}
              className={shortcutClass(active)}
            >
              <Icon
                aria-hidden="true"
                className={`w-[17px] h-[17px] sm:w-[18px] sm:h-[18px] mb-0.5 shrink-0 transition-transform ${active ? "scale-105" : ""}`}
                strokeWidth={active ? 2.3 : 1.9}
              />
              <span
                title={label}
                className="text-[9.5px] sm:text-[11px] tracking-tight truncate w-full text-center leading-none"
              >
                {label}
              </span>
              {active && (
                <span className="w-1 h-1 rounded-full bg-indigo-600 dark:bg-indigo-400 mt-0.5" />
              )}
            </Link>
          );
        })}
        {onMore && (
          <button
            type="button"
            onClick={onMore}
            aria-expanded={moreOpen}
            aria-controls="admin-mobile-navigation"
            className={shortcutClass(moreOpen)}
          >
            <Ellipsis
              aria-hidden="true"
              className="mb-0.5 h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]"
            />
            <span className="text-[9.5px] sm:text-[11px] leading-none">
              More
            </span>
          </button>
        )}
      </div>
    </nav>
  );
}
