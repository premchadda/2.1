import AuditHistoryButton from "../../../../shared/components/common/AuditHistoryButton";
import React from "react";
import RecordHistoryDrawer from "../../../../shared/components/common/RecordHistoryDrawer";
import { RotateCcw } from "lucide-react";

export default function QuestionVersionHistoryModal({
  versionHistory,
  onClose,
  onRestoreVersion,
}) {
  if (!versionHistory?.open) return null;

  return (
    <RecordHistoryDrawer
      title="Question Version History"
      onClose={onClose}
      footer={
        <AuditHistoryButton
          entityType="questions"
          recordId={versionHistory.questionId}
        />
      }
    >
      {versionHistory.loading && (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading version history"
        >
          <span className="sr-only">Loading versions…</span>

          {/* Quality Score Card Skeleton */}
          <div
            aria-hidden="true"
            className="mb-4 rounded-lg border border-indigo-100 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/10 p-3 space-y-2"
          >
            <div className="skeleton-enhanced h-3 w-32 rounded" />
            <div className="flex items-center gap-3">
              <div className="skeleton-enhanced h-7 w-16 rounded" />
              <div className="skeleton-enhanced h-3.5 w-28 rounded" />
            </div>
          </div>

          {/* Version Timeline Rows Skeleton */}
          <ul aria-hidden="true" className="space-y-3">
            {[0, 1, 2].map((rowIdx) => (
              <li
                key={rowIdx}
                className="border border-gray-200 dark:border-gray-700 rounded-xl p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <div className="skeleton-enhanced w-7 h-7 rounded-lg" />
                    <div className="skeleton-enhanced h-4 w-16 rounded" />
                    <div className="skeleton-enhanced h-4 w-14 rounded" />
                  </div>
                  <div className="skeleton-enhanced h-7 w-20 rounded-lg" />
                </div>
                <div className="space-y-1.5">
                  <div className="skeleton-enhanced h-4 w-full rounded" />
                  <div className="skeleton-enhanced h-4 w-3/4 rounded" />
                </div>
                <div className="skeleton-enhanced h-3 w-48 rounded" />
              </li>
            ))}
          </ul>
        </div>
      )}
      {versionHistory.error && (
        <p className="text-sm text-red-600">{versionHistory.error}</p>
      )}
      {versionHistory.data && (
        <>
          {versionHistory.data.quality && (
            <div className="mb-4 rounded-lg border border-indigo-100 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/10 p-3">
              <div className="text-xs font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300 mb-1">
                Current Quality Score
              </div>
              <div className="flex items-center gap-3">
                <div className="text-2xl font-black text-indigo-700 dark:text-indigo-300">
                  {versionHistory.data.quality.score}/100
                </div>
                {versionHistory.data.quality.flags?.length > 0 ? (
                  <ul className="text-xs text-amber-700 dark:text-amber-300 list-disc list-inside">
                    {versionHistory.data.quality.flags.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-xs text-green-700 dark:text-green-300">
                    No issues detected
                  </span>
                )}
              </div>
            </div>
          )}
          {!versionHistory.data.versions ||
          versionHistory.data.versions.length === 0 ? (
            <p className="text-sm text-gray-500">
              No previous versions recorded yet. Versions are created
              automatically each time this question is edited.
            </p>
          ) : (
            <ul className="space-y-3">
              {versionHistory.data.versions.map((v) => (
                <li
                  key={v.version_number}
                  className="border border-gray-200 dark:border-gray-700 rounded-xl p-4"
                >
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 inline-flex items-center justify-center text-xs font-bold">
                        v{v.version_number}
                      </span>
                      {v.is_current && (
                        <span className="text-[10px] font-bold uppercase text-green-700 bg-green-100 px-2 py-0.5 rounded">
                          Current
                        </span>
                      )}
                      <span className="text-[10px] font-bold uppercase text-gray-500 bg-gray-100 px-2 py-0.5 rounded">
                        {v.difficulty}
                      </span>
                    </div>
                    {!v.is_current && (
                      <button
                        onClick={() => onRestoreVersion?.(v.version_number)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 text-white rounded-lg hover:bg-amber-700 text-xs font-medium transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Restore
                      </button>
                    )}
                  </div>
                  <p className="text-sm text-gray-800 dark:text-gray-200 line-clamp-2 mb-1">
                    {v.text}
                  </p>
                  <div className="text-xs text-gray-400">
                    {v.changed_by_name
                      ? `Edited by ${v.changed_by_name}`
                      : "System"}{" "}
                    ·{" "}
                    {v.created_at
                      ? new Date(v.created_at).toLocaleString()
                      : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </RecordHistoryDrawer>
  );
}
