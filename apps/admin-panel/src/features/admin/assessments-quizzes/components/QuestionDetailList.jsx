import React from "react";
import PropTypes from "prop-types";
import {
  Plus,
  Eye,
  Edit2,
  X,
  CheckCircle,
  Trash2,
  FileText,
} from "lucide-react";
import { QuestionCardListSkeleton } from "./LoadingSpinner";
import Badge from "../../../../shared/components/ui/Badge";
import EmptyState from "../../../../shared/components/ui/EmptyState";
import MathRenderer from "../../../../shared/components/MathRenderer";
import JsonTestQuestionPreview from "./JsonTestQuestionPreview.jsx";
import { DIFFICULTY_LEVELS } from "../../../../shared/config/difficultyConfig.js";
import {
  QUESTION_TYPES,
  STATUS_OPTIONS,
} from "../../../../shared/config/questionConstants.js";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

/**
 * Level 3: Question Detail Cards & Listing Component
 * Displays section filter tabs, question cards with full math rendering,
 * options, solutions, metadata tags, bulk actions, and pagination controls.
 */
export default function QuestionDetailList({
  testQuestions = [],
  filteredTestQuestions = [],
  paginatedQuestions = [],
  selectedSection = "all",
  setSelectedSection,
  sectionCounts = new Map(),
  currentPage = 1,
  setCurrentPage,
  totalPages = 1,
  questionsPerPage = 10,
  testQuestionsLoading = false,
  selectedIds = [],
  setSelectedIds,
  onBulkDifficulty,
  onBulkDelete,
  onQuestionPreview,
  onEditQuestion,
  onToggleStatus,
  onDeleteQuestion,
  onAddQuestion,
  selectedTest = null,
  jsonFilePreview,
}) {
  if (jsonFilePreview?.enabled)
    return (
      <JsonTestQuestionPreview
        preview={jsonFilePreview}
        onQuestionPreview={onQuestionPreview}
      />
    );
  return (
    <div>
      {/* Section Tabs */}
      <div className="mb-4 bg-white dark:bg-gray-800 border border-gray-200 dark:border-slate-700 rounded-xl p-3 flex gap-2 overflow-x-auto">
        <button
          type="button"
          onClick={() => {
            setSelectedSection?.("all");
            setCurrentPage?.(1);
          }}
          className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
            selectedSection === "all"
              ? "bg-gray-900 dark:bg-indigo-600 text-white"
              : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-gray-600"
          }`}
        >
          All Sections ({testQuestions.length})
        </button>
        {[...sectionCounts.entries()].map(([section, count]) => (
          <button
            key={section}
            type="button"
            onClick={() => {
              setSelectedSection?.(section);
              setCurrentPage?.(1);
            }}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
              selectedSection === section
                ? "bg-gray-900 dark:bg-indigo-600 text-white"
                : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-gray-600"
            }`}
          >
            {section} ({count})
          </button>
        ))}
      </div>

      {/* Summary Header & Add Question Action */}
      <div className="flex items-center justify-between mb-4 px-4 py-3 bg-slate-50 dark:bg-gray-800/80 rounded-xl border border-slate-200 dark:border-slate-700">
        <span className="text-sm text-slate-500 dark:text-slate-400">
          <strong className="text-slate-900 dark:text-slate-100">
            {filteredTestQuestions.length}
          </strong>{" "}
          questions
          {selectedSection !== "all"
            ? ` in ${selectedSection}`
            : " in this test"}
        </span>
        <button
          type="button"
          onClick={onAddQuestion}
          className="flex items-center gap-1.5 px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white border-0 rounded-lg cursor-pointer text-[13px] font-semibold transition-colors"
        >
          <Plus className="w-4 h-4" />
          Add Question
        </button>
      </div>

      {/* Questions Content */}
      {testQuestionsLoading && filteredTestQuestions.length === 0 ? (
        <QuestionCardListSkeleton
          count={4}
          showBulkToolbar={true}
          variant="detail"
          label="Loading questions for this test..."
        />
      ) : filteredTestQuestions.length > 0 ? (
        <div className="flex flex-col gap-3">
          {/* Bulk Action Toolbar */}
          <div className="flex items-center gap-3 px-3 py-2 bg-slate-50 dark:bg-gray-800/80 rounded-[10px] border border-slate-200 dark:border-slate-700">
            <input
              type="checkbox"
              aria-label="Select all questions on this page"
              checked={
                selectedIds.length === paginatedQuestions.length &&
                paginatedQuestions.length > 0
              }
              onChange={(e) =>
                setSelectedIds?.(
                  e.target.checked
                    ? paginatedQuestions.map((q) => q._id || q.id)
                    : [],
                )
              }
              className="w-4 h-4 accent-indigo-500 cursor-pointer"
            />
            <span className="text-[13px] text-slate-500 dark:text-slate-400 font-medium">
              {selectedIds.length > 0
                ? `${selectedIds.length} selected`
                : "Select all"}
            </span>
            {selectedIds.length > 0 && (
              <div className="ml-auto flex items-center gap-2 flex-wrap">
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                  Bulk Actions:
                </span>
                <button
                  type="button"
                  onClick={() => onBulkDifficulty?.("easy")}
                  className="px-2.5 py-1 text-xs font-semibold bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700/50 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
                >
                  Set Easy
                </button>
                <button
                  type="button"
                  onClick={() => onBulkDifficulty?.("medium")}
                  className="px-2.5 py-1 text-xs font-semibold bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-700/50 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors"
                >
                  Set Medium
                </button>
                <button
                  type="button"
                  onClick={() => onBulkDifficulty?.("hard")}
                  className="px-2.5 py-1 text-xs font-semibold bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-700/50 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors"
                >
                  Set Hard
                </button>
                <button
                  type="button"
                  onClick={onBulkDelete}
                  className="px-3 py-[5px] bg-red-500 hover:bg-red-600 text-white border-0 rounded-lg cursor-pointer text-xs font-semibold transition-colors"
                >
                  Delete ({selectedIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds?.([])}
                  className="px-2 py-1 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 font-medium"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {/* Question Cards Mapping */}
          {paginatedQuestions.map((q, idx) => {
            const actualIdx = (currentPage - 1) * questionsPerPage + idx;
            const difficulty =
              DIFFICULTY_LEVELS.find((d) => d.value === q.difficulty) ||
              DIFFICULTY_LEVELS[1];
            const status =
              STATUS_OPTIONS.find((s) => s.value === q.status) ||
              STATUS_OPTIONS[1];
            const type =
              QUESTION_TYPES.find((t) => t.value === q.type) ||
              QUESTION_TYPES[0];

            return (
              <div
                key={q._id || q.id || idx}
                className="p-5 bg-white dark:bg-gray-800 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 rounded-[14px] transition-colors"
              >
                {/* Question header */}
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <input
                      type="checkbox"
                      aria-label={`Select question ${q._id || q.id}`}
                      checked={selectedIds.includes(q._id || q.id)}
                      onChange={(e) => {
                        const qId = q._id || q.id;
                        if (e.target.checked)
                          setSelectedIds?.([...selectedIds, qId]);
                        else
                          setSelectedIds?.(
                            selectedIds.filter((id) => id !== qId),
                          );
                      }}
                      className="w-4 h-4 accent-indigo-500 cursor-pointer"
                    />
                    <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-900/40 text-indigo-500 dark:text-indigo-300 text-[13px] font-bold">
                      {actualIdx + 1}
                    </span>
                    <Badge variant="info">{type.label}</Badge>
                    <Badge className={difficulty.color}>
                      {difficulty.label}
                    </Badge>
                    <Badge className={status.color}>{status.label}</Badge>
                    {q.marks && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        <strong className="text-emerald-600 dark:text-emerald-400">
                          +{q.marks}
                        </strong>
                        {q.negativeMarks > 0 && (
                          <span className="text-red-600 dark:text-red-400">
                            {" "}
                            / -{q.negativeMarks}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onQuestionPreview?.(q)}
                      className="p-1.5 bg-transparent border-0 rounded-md cursor-pointer text-slate-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 hover:text-emerald-500 dark:hover:text-emerald-400 transition-all"
                      title="Preview"
                      aria-label="Preview question"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditQuestion?.(q)}
                      className="p-1.5 bg-transparent border-0 rounded-md cursor-pointer text-slate-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-500 dark:hover:text-indigo-400 transition-all"
                      title="Edit"
                      aria-label="Edit question"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleStatus?.(q)}
                      className="p-1.5 bg-transparent border-0 rounded-md cursor-pointer text-slate-400 hover:bg-green-50 dark:hover:bg-green-900/30 hover:text-green-600 dark:hover:text-green-400 transition-all"
                      title={q.status === "active" ? "Deactivate" : "Activate"}
                      aria-label={
                        q.status === "active" ? "Deactivate" : "Activate"
                      }
                    >
                      {q.status === "active" ? (
                        <X className="w-4 h-4" />
                      ) : (
                        <CheckCircle className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteQuestion?.(q._id || q.id)}
                      className="p-1.5 bg-transparent border-0 rounded-md cursor-pointer text-slate-400 hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-600 dark:hover:text-red-400 transition-all"
                      title="Delete"
                      aria-label="Delete question"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Question text with MathRenderer */}
                <div
                  className={`text-[15px] text-slate-900 dark:text-slate-100 leading-relaxed ${
                    q.options?.length > 0 ? "mb-4" : "mb-0"
                  }`}
                >
                  <MathRenderer content={q.questionText} />
                </div>

                {/* Options */}
                {q.options?.length > 0 && (
                  <div
                    className={`grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2 ${
                      q.explanation ? "mb-3.5" : "mb-0"
                    }`}
                  >
                    {q.options.map((opt, oi) => {
                      const isCorrect = Array.isArray(q.correctOption)
                        ? q.correctOption.some((v) => String(v) === String(oi))
                        : q.correctOption !== null &&
                          q.correctOption !== undefined &&
                          q.correctOption !== "" &&
                          String(q.correctOption) === String(oi);

                      return (
                        <div
                          key={oi}
                          className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-[10px] border text-sm ${
                            isCorrect
                              ? "border-green-300 dark:border-green-700/70 bg-green-50 dark:bg-green-900/25 text-green-800 dark:text-green-300"
                              : "border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-gray-900/60 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold shrink-0 ${
                              isCorrect
                                ? "bg-green-500 text-white"
                                : "bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300"
                            }`}
                          >
                            {isCorrect ? "✓" : LETTERS[oi]}
                          </span>
                          <MathRenderer content={opt} />
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Explanation */}
                {q.explanation && (
                  <div className="px-4 py-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/50 rounded-[10px] text-[13px] text-amber-800 dark:text-amber-200 leading-normal">
                    <strong className="block mb-1 text-[11px] uppercase tracking-[0.5px] text-amber-700 dark:text-amber-400">
                      Solution Explanation:
                    </strong>
                    <MathRenderer content={q.explanation} />
                  </div>
                )}

                {/* Tags & Metadata footer */}
                {(q.subject || q.tags?.length > 0) && (
                  <div className="flex items-center gap-2 mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-700 flex-wrap">
                    {q.subject && (
                      <span className="text-[11px] font-semibold px-2 py-[3px] bg-violet-50 dark:bg-violet-900/30 text-violet-600 dark:text-violet-300 rounded-md">
                        {q.subjectName || q.subject}
                      </span>
                    )}
                    {q.chapter && (
                      <span className="text-[11px] font-medium px-2 py-[3px] bg-slate-100 dark:bg-slate-700/70 text-slate-500 dark:text-slate-300 rounded-md">
                        {q.chapter}
                      </span>
                    )}
                    {q.tags?.map((tag, ti) => (
                      <span
                        key={ti}
                        className="text-[11px] font-medium px-2 py-[3px] bg-slate-100 dark:bg-slate-700/70 text-slate-500 dark:text-slate-300 rounded-md"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-5 p-4 bg-slate-50 dark:bg-gray-800/80 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-[13px] text-slate-500 dark:text-slate-400">
                Showing {(currentPage - 1) * questionsPerPage + 1} -{" "}
                {Math.min(
                  currentPage * questionsPerPage,
                  filteredTestQuestions.length,
                )}{" "}
                of {filteredTestQuestions.length} questions
              </span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentPage?.(1)}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 bg-white dark:bg-gray-800 border border-slate-200 dark:border-slate-700 rounded-md text-[13px] text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer transition-colors"
                >
                  First
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentPage?.((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 bg-white dark:bg-gray-800 border border-slate-200 dark:border-slate-700 rounded-md text-[13px] text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer transition-colors"
                >
                  Previous
                </button>
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  let pageNum;
                  if (totalPages <= 5) {
                    pageNum = i + 1;
                  } else if (currentPage <= 3) {
                    pageNum = i + 1;
                  } else if (currentPage >= totalPages - 2) {
                    pageNum = totalPages - 4 + i;
                  } else {
                    pageNum = currentPage - 2 + i;
                  }
                  return (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setCurrentPage?.(pageNum)}
                      className={`w-8 h-8 border rounded-md cursor-pointer text-[13px] transition-colors ${
                        currentPage === pageNum
                          ? "bg-indigo-500 border-indigo-500 font-bold text-white"
                          : "bg-white dark:bg-gray-800 border-slate-200 dark:border-slate-700 font-medium text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700"
                      }`}
                    >
                      {pageNum}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() =>
                    setCurrentPage?.((p) => Math.min(totalPages, p + 1))
                  }
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 bg-white dark:bg-gray-800 border border-slate-200 dark:border-slate-700 rounded-md text-[13px] text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer transition-colors"
                >
                  Next
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentPage?.(totalPages)}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 bg-white dark:bg-gray-800 border border-slate-200 dark:border-slate-700 rounded-md text-[13px] text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer transition-colors"
                >
                  Last
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <EmptyState
          icon={FileText}
          title="No Questions in this Test"
          description={`"${selectedTest?.title || selectedTest?.name || "This test"}" has no questions yet. Add your first question.`}
          action={
            <button
              type="button"
              onClick={onAddQuestion}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
            >
              <Plus className="w-4 h-4" />
              Add Question
            </button>
          }
        />
      )}
    </div>
  );
}

QuestionDetailList.propTypes = {
  testQuestions: PropTypes.array,
  filteredTestQuestions: PropTypes.array,
  paginatedQuestions: PropTypes.array,
  selectedSection: PropTypes.string,
  setSelectedSection: PropTypes.func,
  sectionCounts: PropTypes.instanceOf(Map),
  currentPage: PropTypes.number,
  setCurrentPage: PropTypes.func,
  totalPages: PropTypes.number,
  questionsPerPage: PropTypes.number,
  testQuestionsLoading: PropTypes.bool,
  selectedIds: PropTypes.array,
  setSelectedIds: PropTypes.func,
  onBulkDifficulty: PropTypes.func,
  onBulkDelete: PropTypes.func,
  onQuestionPreview: PropTypes.func,
  onEditQuestion: PropTypes.func,
  onToggleStatus: PropTypes.func,
  onDeleteQuestion: PropTypes.func,
  onAddQuestion: PropTypes.func,
  selectedTest: PropTypes.object,
  jsonFilePreview: PropTypes.object,
};
