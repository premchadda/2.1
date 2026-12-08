import SeasonRolloverPanel from "./components/SeasonRolloverPanel";

export default function ExamSeasonsManager() {
  return (
    <div className="p-3.5 sm:p-5 md:p-6 pb-24 sm:pb-8 max-w-7xl mx-auto">
      <div className="mb-4 sm:mb-6 min-w-0">
        <h1 className="text-lg sm:text-2xl font-bold text-gray-900 dark:text-white truncate">
          Exam Seasons
        </h1>
        <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-0.5">
          Manage year-wise exam cycles, rollover drafts, and series templates.
        </p>
      </div>
      <SeasonRolloverPanel />
    </div>
  );
}
