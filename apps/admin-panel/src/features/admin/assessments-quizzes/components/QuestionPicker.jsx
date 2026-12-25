import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useId } from "react";
import { Search, X } from "lucide-react";
import { getQuestionId } from "./questionHelpers";

export default function QuestionPicker({
  description,
  search,
  onSearch,
  questions,
  loading,
  onLoadMore,
  onClose,
  dismissDisabled = false,
  renderAction,
  renderMetadata,
  children,
}) {
  const titleId = useId();

  return (
    <DialogSurface
      labelledBy={titleId}
      onDismiss={onClose}
      dismissDisabled={dismissDisabled}
      aria-busy={dismissDisabled}
      closeOnBackdrop
      className="fixed inset-0 z-[9980] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-700"
      >
        <header className="px-5 py-4 flex items-center justify-between border-b dark:border-gray-700">
          <div>
            <h3
              id={titleId}
              className="text-sm font-bold text-gray-900 dark:text-white"
            >
              Select questions from Question Bank
            </h3>
            {description && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={dismissDisabled}
            aria-label="Close question picker"
            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <X className="w-4 h-4" />
          </button>
        </header>
        <div className="relative p-3 border-b dark:border-gray-700">
          <Search
            className="w-4 h-4 absolute left-6 top-1/2 -translate-y-1/2 text-gray-400"
            aria-hidden="true"
          />
          <input
            data-dialog-initial-focus
            type="search"
            aria-label="Search bank questions"
            placeholder="Search by question text or subject"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            className="w-full rounded-xl border px-9 py-2 text-sm bg-gray-50 dark:bg-gray-800 dark:border-gray-700"
          />
        </div>
        <div
          className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2"
          aria-busy={loading}
        >
          {questions.map((question) => {
            const id = getQuestionId(question);
            const text =
              question.questionText ||
              question.question_text ||
              question.text?.en ||
              question.text;
            if (id == null) return null;
            return (
              <div
                key={id}
                className="flex items-center justify-between gap-3 rounded-xl border p-3 bg-gray-50 dark:bg-gray-800/60 dark:border-gray-700"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold line-clamp-2">
                    {typeof text === "string" ? text : "Question " + id}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {renderMetadata(question)}
                  </p>
                </div>
                {renderAction(question, id)}
              </div>
            );
          })}
          {questions.length === 0 && (
            <p className="py-8 text-center text-sm text-gray-500" role="status">
              {loading
                ? "Loading questions…"
                : "No available questions match your search."}
            </p>
          )}
          {onLoadMore && (
            <button
              type="button"
              disabled={loading}
              onClick={onLoadMore}
              className="w-full py-2 text-sm font-semibold text-indigo-600 dark:text-indigo-400 disabled:opacity-50"
            >
              {loading ? "Loading…" : "Load More Questions"}
            </button>
          )}
        </div>
        <footer className="flex items-center justify-between gap-2 border-t p-3 dark:border-gray-700">
          {children}
        </footer>
      </div>
    </DialogSurface>
  );
}
