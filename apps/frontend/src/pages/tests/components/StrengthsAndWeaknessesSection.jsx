import { useMemo, useState } from "react";
import { Compass, AlertCircle, CheckCircle2, MinusCircle } from "lucide-react";

const STATUS_CIRCLE_STYLES = {
  correct:
    "bg-emerald-500 text-white border-emerald-600/30 hover:bg-emerald-600 shadow-2xs",
  wrong:
    "bg-rose-500 text-white border-rose-600/30 hover:bg-rose-600 shadow-2xs",
  skipped:
    "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700",
};

export default function StrengthsAndWeaknessesSection({
  sectionRef,
  buckets = [],
  hasTopicTags = false,
  onJumpToQuestion,
}) {
  const [activeTab, setActiveTab] = useState("weak");

  const { weakList, strongList, unattemptedList } = useMemo(() => {
    const weak = buckets
      .filter(
        (b) => b.wrong > 0 || (b.correct + b.wrong > 0 && b.accuracy < 70),
      )
      .sort((a, b) => a.accuracy - b.accuracy || b.wrong - a.wrong);

    const strong = buckets
      .filter((b) => b.correct > 0 && b.accuracy >= 70)
      .sort((a, b) => b.accuracy - a.accuracy || b.correct - a.correct);

    const unattempted = buckets
      .filter((b) => b.unattempted > 0)
      .sort((a, b) => b.unattempted - a.unattempted || b.total - a.total);

    return {
      weakList:
        weak.length > 0
          ? weak
          : [...buckets]
              .filter((b) => b.correct + b.wrong > 0)
              .sort((a, b) => a.accuracy - b.accuracy),
      strongList:
        strong.length > 0
          ? strong
          : [...buckets]
              .filter((b) => b.correct > 0)
              .sort((a, b) => b.accuracy - a.accuracy),
      unattemptedList: unattempted,
    };
  }, [buckets]);

  if (!buckets || buckets.length === 0) {
    return null;
  }

  const tabs = [
    {
      id: "weak",
      label: hasTopicTags ? "Weak Chapters" : "Weak Areas",
      count: weakList.length,
      icon: AlertCircle,
    },
    {
      id: "strong",
      label: hasTopicTags ? "Strong Chapters" : "Strong Areas",
      count: strongList.length,
      icon: CheckCircle2,
    },
    {
      id: "unattempted",
      label: "Unattempted",
      count: unattemptedList.length,
      icon: MinusCircle,
    },
  ];

  const rows =
    activeTab === "strong"
      ? strongList
      : activeTab === "unattempted"
        ? unattemptedList
        : weakList;

  return (
    <section
      ref={sectionRef}
      data-section-id="strengths"
      className="scroll-mt-4"
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
        {/* Soft Mixed Faded Section Header */}
        <div className="bg-gradient-to-r from-rose-50/65 via-indigo-50/45 to-emerald-50/60 dark:from-rose-950/25 dark:via-indigo-950/20 dark:to-emerald-950/25 px-4 sm:px-5 py-3.5 border-b border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Compass className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                Your Weaknesses &amp; Strengths
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {hasTopicTags
                  ? "Topic accuracy & clickable question-by-question breakdown"
                  : "Subject accuracy & clickable question-by-question breakdown"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500" /> Right
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-rose-500" /> Wrong
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600" />{" "}
              Skipped
            </span>
          </div>
        </div>

        <div className="p-3.5 sm:p-5 space-y-4">
          {/* Sub-Tabs Row matching screenshot */}
          <div
            role="tablist"
            aria-label="Weakness and strength categories"
            className="flex items-center gap-1.5 sm:gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2.5 overflow-x-auto scrollbar-none"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    isActive
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/80"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-black tabular-nums ${
                      isActive
                        ? "bg-white/20 text-white"
                        : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Rows List */}
          {rows.length === 0 ? (
            <div className="py-6 text-center text-xs font-medium text-slate-500 dark:text-slate-400">
              No areas fall into this category for this test.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rows.slice(0, 8).map((item, idx) => {
                const attempted = item.correct + item.wrong;
                const progressPct =
                  activeTab === "unattempted"
                    ? Math.round(
                        (item.unattempted / Math.max(1, item.total)) * 100,
                      )
                    : item.accuracy;
                const barColor =
                  activeTab === "strong"
                    ? "bg-emerald-500"
                    : activeTab === "unattempted"
                      ? "bg-slate-400 dark:bg-slate-500"
                      : item.accuracy >= 50
                        ? "bg-amber-500"
                        : "bg-rose-500";

                return (
                  <div
                    key={item.name}
                    className="py-3 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    {/* Left: Rank + Name + Metric Bar */}
                    <div className="sm:w-[44%] min-w-0 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex items-baseline gap-1.5">
                          <span className="text-xs font-bold text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                            {idx + 1}.
                          </span>
                          <span
                            className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate"
                            title={item.name}
                          >
                            {item.name}
                          </span>
                        </div>
                        <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {item.correct}/{item.total} right
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap w-20 shrink-0 tabular-nums">
                          {activeTab === "unattempted"
                            ? `${item.unattempted} skipped`
                            : attempted > 0
                              ? `Correct: ${item.accuracy}%`
                              : "Unattempted"}
                        </span>
                        <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                            style={{
                              width: `${Math.max(progressPct > 0 ? 4 : 0, progressPct)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Right: Question Status Circles */}
                    <div className="sm:w-[54%] flex flex-wrap items-center gap-1.5">
                      {item.questionPills.slice(0, 18).map((qItem) => (
                        <button
                          key={qItem.index}
                          type="button"
                          onClick={() =>
                            onJumpToQuestion?.(qItem.index, item.section)
                          }
                          title={`Q${qItem.index} (${qItem.status}) — view solution`}
                          aria-label={`Question ${qItem.index}, ${qItem.status}, view solution`}
                          className={`w-6 h-6 rounded-full border text-[10px] font-black tabular-nums flex items-center justify-center transition-transform hover:scale-110 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                            STATUS_CIRCLE_STYLES[qItem.status] ||
                            STATUS_CIRCLE_STYLES.skipped
                          }`}
                        >
                          {qItem.index}
                        </button>
                      ))}
                      {item.questionPills.length > 18 && (
                        <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 px-1.5 tabular-nums">
                          +{item.questionPills.length - 18} more
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
