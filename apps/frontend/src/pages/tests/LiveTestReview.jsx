import { useState } from "react";
import { useParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CheckCircle,
  XCircle,
  MinusCircle,
} from "lucide-react";
import { api } from "../../shared/lib/dataService";
import { isAttemptAnswerBlank } from "../../shared/utils/attemptAnswers.js";
import sanitizeHtml from "../../shared/lib/sanitizeHtml";
import MathRenderer from "../../shared/components/MathRenderer";
import PassagePanel from "../../shared/components/PassagePanel";
import QuestionDirections from "../../shared/components/QuestionDirections";
import { renderClozeBlanks } from "@trstprep/shared-config";

const optionLabel = (option) =>
  String(
    option && typeof option === "object"
      ? (option.text ?? option.en ?? option.label ?? option.value ?? "")
      : (option ?? ""),
  );

const matchesLegacyOption = (raw, option, index) => {
  const answers = Array.isArray(raw) ? raw : [raw];
  return answers.some((value) => {
    if (value == null) return false;
    const trimmed = String(value).trim();
    if (!trimmed) return false;
    if (
      optionLabel(option) === String(value) ||
      optionLabel(option).trim() === trimmed
    ) {
      return true;
    }
    if (/^-?\d+$/.test(trimmed) && index === Number(trimmed)) return true;
    if (
      /^[A-Za-z]$/.test(trimmed) &&
      String.fromCharCode(65 + index) === trimmed.toUpperCase()
    ) {
      return true;
    }
    return false;
  });
};

export default function LiveTestReview() {
  const { liveTestId } = useParams();
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);

  const {
    data: result,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["live-test-review", liveTestId],
    queryFn: async () => {
      const response = await api.get(`/api/live-tests/${liveTestId}/result`);
      return response.data?.data || null;
    },
    staleTime: 1000 * 60,
  });

  if (isLoading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading live test review"
        className="min-h-screen bg-slate-50 dark:bg-slate-900 py-8 px-4"
      >
        <span className="sr-only">Loading review...</span>
        <div className="max-w-5xl mx-auto space-y-6">
          {/* Review Header Skeleton */}
          <div className="flex items-center justify-between">
            <div
              aria-hidden="true"
              className="h-5 w-32 rounded skeleton-enhanced"
            />
            <div
              aria-hidden="true"
              className="h-4 w-28 rounded skeleton-enhanced"
            />
          </div>

          {/* Question & Solution Block Skeleton */}
          <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-8 space-y-6">
            <div className="flex items-center gap-3">
              <div
                aria-hidden="true"
                className="w-12 h-12 rounded-2xl skeleton-enhanced shrink-0"
              />
              <div className="space-y-1.5">
                <div
                  aria-hidden="true"
                  className="h-3.5 w-24 rounded skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-6 w-44 rounded skeleton-enhanced"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div
                aria-hidden="true"
                className="h-5 w-full rounded skeleton-enhanced"
              />
              <div
                aria-hidden="true"
                className="h-5 w-5/6 rounded skeleton-enhanced"
              />
            </div>

            <div className="space-y-2">
              {[1, 2, 3, 4].map((opt) => (
                <div
                  key={opt}
                  className="rounded-xl border-2 border-slate-200 dark:border-slate-700 px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div
                    aria-hidden="true"
                    className="h-4 w-2/3 rounded skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-4 w-16 rounded skeleton-enhanced shrink-0"
                  />
                </div>
              ))}
            </div>

            <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 p-5 space-y-2.5">
              <div
                aria-hidden="true"
                className="h-3 w-24 rounded skeleton-enhanced"
              />
              <div
                aria-hidden="true"
                className="h-4 w-full rounded skeleton-enhanced"
              />
              <div
                aria-hidden="true"
                className="h-4 w-4/5 rounded skeleton-enhanced"
              />
            </div>
          </div>

          {/* Bottom Navigator Card Skeleton */}
          <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-4 flex items-center justify-between gap-4">
            <div
              aria-hidden="true"
              className="h-10 w-24 rounded-2xl skeleton-enhanced shrink-0"
            />
            <div className="hidden sm:grid grid-cols-10 gap-2">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  aria-hidden="true"
                  className="w-9 h-9 rounded-xl skeleton-enhanced"
                />
              ))}
            </div>
            <div
              aria-hidden="true"
              className="h-10 w-20 rounded-2xl skeleton-enhanced shrink-0"
            />
          </div>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <p className="text-slate-600 font-semibold mb-2">
            Couldn&apos;t load the review.
          </p>
          <p className="text-slate-400 text-sm mb-4">
            {error?.message ||
              "Something went wrong while fetching your result."}
          </p>
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            className="px-4 py-2 rounded-2xl bg-indigo-600 text-white font-semibold disabled:opacity-50"
          >
            {isFetching ? "Retrying..." : "Try Again"}
          </button>
        </div>
      </div>
    );
  }

  const questions = result?.questions || [];
  const currentQuestion = questions[currentQuestionIndex];

  if (!result || !currentQuestion) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <p className="text-slate-600 font-semibold mb-4">
            Review data is not available.
          </p>
          <Link
            to={`/live-test-results/${liveTestId}`}
            className="text-indigo-600 hover:text-indigo-700 font-semibold"
          >
            Back to Results
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link
            to={`/live-test-results/${liveTestId}`}
            className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900 font-medium"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Results
          </Link>
          <div className="text-sm text-slate-500">
            Question {currentQuestionIndex + 1} of {questions.length}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-8">
          <div className="flex items-center gap-3 mb-6">
            {currentQuestion.isCorrect ? (
              <div className="w-12 h-12 rounded-2xl bg-green-50 flex items-center justify-center">
                <CheckCircle className="w-6 h-6 text-green-600" />
              </div>
            ) : currentQuestion.answered ? (
              <div className="w-12 h-12 rounded-2xl bg-red-50 flex items-center justify-center">
                <XCircle className="w-6 h-6 text-red-600" />
              </div>
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center">
                <MinusCircle className="w-6 h-6 text-slate-500" />
              </div>
            )}
            <div>
              <div className="text-sm font-bold uppercase tracking-widest text-slate-400">
                {currentQuestion.subject}
              </div>
              <div className="text-xl font-black text-slate-900">
                {currentQuestion.isCorrect
                  ? "Correct Answered"
                  : currentQuestion.answered
                    ? "Incorrect Answered"
                    : "Skipped Question"}
              </div>
            </div>
          </div>

          <div className="text-slate-800 text-sm sm:text-base font-semibold mb-5 leading-relaxed">
            <PassagePanel
              key={currentQuestion.passageId ?? "passage"}
              passage={currentQuestion.passage}
              passageHi={
                currentQuestion.passageHi ?? currentQuestion.passage_hi
              }
              title={currentQuestion.passageTitle}
              defaultOpen={false}
            />
            <QuestionDirections
              directions={currentQuestion.directions}
              directionsHi={
                currentQuestion.directionsHi ?? currentQuestion.directions_hi
              }
            />
            <MathRenderer
              text={sanitizeHtml(renderClozeBlanks(currentQuestion.text || ""))}
            />
          </div>

          {result?.reviewUsesLegacyQuestions && (
            <p className="mb-3 text-xs text-amber-700">
              This older attempt has no saved question version. The review may
              differ from what you saw during the test.
            </p>
          )}
          {!currentQuestion.options.length && (
            <div className="mb-3 text-sm space-y-2">
              <div>
                Your answer:{" "}
                {isAttemptAnswerBlank(
                  currentQuestion,
                  currentQuestion.userAnswer,
                )
                  ? "Not answered"
                  : String(currentQuestion.userAnswer)}
              </div>
              <div>
                Correct answer:{" "}
                {isAttemptAnswerBlank(
                  currentQuestion,
                  currentQuestion.correctOption,
                )
                  ? "Unavailable"
                  : String(currentQuestion.correctOption)}
              </div>
            </div>
          )}
          <div className="space-y-2">
            {currentQuestion.options.map((option, index) => {
              const rawCorrect =
                currentQuestion.correctOption ??
                currentQuestion.correct_option ??
                currentQuestion.correct_option_id ??
                currentQuestion.correctOptionId ??
                currentQuestion.correctAnswer ??
                currentQuestion.correct_answer ??
                currentQuestion.correct ??
                currentQuestion.answer;
              const optionIdList =
                currentQuestion.optionIds ?? currentQuestion.option_ids ?? [];
              const optionId = optionIdList[index];
              const correctIds =
                currentQuestion.correctOptionIds ??
                currentQuestion.correct_option_ids;
              const isCorrectOption =
                optionId && correctIds?.length
                  ? correctIds.includes(optionId)
                  : matchesLegacyOption(rawCorrect, option, index);
              const rawUserAns =
                currentQuestion.userAnswer ?? currentQuestion.selectedOption;
              const selected = Array.isArray(rawUserAns)
                ? rawUserAns
                : [rawUserAns];
              const hasOptionIdSelection =
                optionId &&
                currentQuestion.attemptQuestionId &&
                selected.some((val) => optionIdList.includes(val));
              const isSelectedOption = hasOptionIdSelection
                ? selected.includes(optionId)
                : matchesLegacyOption(rawUserAns, option, index);

              let optionClasses = "border-slate-200 bg-white";
              if (isCorrectOption)
                optionClasses = "border-green-500 bg-green-50";
              if (isSelectedOption && !isCorrectOption)
                optionClasses = "border-red-500 bg-red-50";

              return (
                <div
                  key={index}
                  className={`rounded-xl border-2 px-3.5 py-2.5 ${optionClasses}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-slate-800 flex-1 min-w-0 text-xs sm:text-sm font-medium">
                      <MathRenderer text={sanitizeHtml(optionLabel(option))} />
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] font-bold shrink-0">
                      {isCorrectOption && (
                        <span className="text-green-600 bg-green-100 dark:bg-green-900/40 px-1.5 py-0.5 rounded">
                          Correct
                        </span>
                      )}
                      {isSelectedOption && (
                        <span className="text-indigo-600 bg-indigo-100 dark:bg-indigo-900/40 px-1.5 py-0.5 rounded">
                          Your Answer
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {currentQuestion.explanation && (
            <div className="mt-8 rounded-2xl bg-slate-50 border border-slate-200 p-5">
              <div className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-2">
                Explanation
              </div>
              <div className="text-slate-700 leading-relaxed">
                <MathRenderer
                  text={sanitizeHtml(currentQuestion.explanation)}
                />
              </div>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-4 flex items-center justify-between">
          <button
            onClick={() =>
              setCurrentQuestionIndex((index) => Math.max(0, index - 1))
            }
            disabled={currentQuestionIndex === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl border border-slate-200 text-slate-700 font-medium disabled:opacity-50"
          >
            <ChevronLeft className="w-4 h-4" />
            Previous
          </button>

          <div className="grid grid-cols-6 md:grid-cols-10 gap-2">
            {questions.map((question, index) => (
              <button
                key={index}
                onClick={() => setCurrentQuestionIndex(index)}
                className={`w-9 h-9 rounded-xl text-sm font-bold ${
                  index === currentQuestionIndex
                    ? "bg-indigo-600 text-white"
                    : question.isCorrect
                      ? "bg-green-100 text-green-700"
                      : question.answered
                        ? "bg-red-100 text-red-700"
                        : "bg-slate-100 text-slate-700"
                }`}
              >
                {index + 1}
              </button>
            ))}
          </div>

          <button
            onClick={() =>
              setCurrentQuestionIndex((index) =>
                Math.min(questions.length - 1, index + 1),
              )
            }
            disabled={currentQuestionIndex === questions.length - 1}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl border border-slate-200 text-slate-700 font-medium disabled:opacity-50"
          >
            Next
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
