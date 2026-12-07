import { Link } from "react-router-dom";

const SHORTCUTS = [
  ["dashboard", "Home"],
  ["tests", "Assessments"],
  ["questions", "Question Bank"],
  ["users-permissions", "Users"],
  ["system-health", "Operations"],
  ["settings", "Settings"],
];

export default function AdminBottomNav({ currentPageId, workspaces }) {
  const navItems = SHORTCUTS.flatMap(([id, label]) => {
    const item = workspaces.find((workspace) => workspace.id === id);
    return item ? [{ ...item, label }] : [];
  });

  return (
    <nav
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 pointer-events-none pb-2 sm:pb-3"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 8px) + 4px)" }}
    >
      <div className="pointer-events-auto relative flex items-center justify-around gap-0.5 px-1 py-1 mx-2 sm:mx-3 bg-white/95 dark:bg-gray-900/95 rounded-2xl shadow-lg shadow-black/10 border border-gray-200/90 dark:border-gray-800 backdrop-blur-md transition-all">
        {navItems.map(({ id, icon: Icon, label, path }) => {
          const active = id === currentPageId;
          return (
            <Link
              key={path}
              to={path}
              aria-current={active ? "page" : undefined}
              className={`relative flex flex-col items-center justify-center py-1 px-0.5 sm:px-1.5 min-w-0 flex-1 rounded-xl transition-all tap-feedback ${
                active
                  ? "text-indigo-600 dark:text-indigo-400 font-bold bg-indigo-50/80 dark:bg-indigo-950/50"
                  : "text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
              }`}
            >
              <Icon
                className={`w-[17px] h-[17px] sm:w-[18px] sm:h-[18px] mb-0.5 shrink-0 transition-transform ${active ? "scale-105" : ""}`}
                strokeWidth={active ? 2.3 : 1.9}
              />
              <span
                title={label}
                className={`text-[9.5px] sm:text-[11px] tracking-tight truncate w-full text-center leading-none ${active ? "font-bold" : "font-medium"}`}
              >
                {label}
              </span>

              {/* Clean Active Dot */}
              {active && (
                <span className="w-1 h-1 rounded-full bg-indigo-600 dark:bg-indigo-400 mt-0.5" />
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
