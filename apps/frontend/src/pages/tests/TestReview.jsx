import { useState, useEffect, useMemo, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { useNavigate, useLocation, useParams, Link } from "react-router-dom";
import {
  LayoutGrid,
  ChevronLeft,
  ChevronRight,
  X,
  CheckCircle,
  XCircle,
  ArrowLeft,
  LayoutDashboard,
  RotateCcw,
  Eye,
  Sparkles,
  BookOpen,
  Printer,
  Users,
  Filter,
  Check,
  HelpCircle,
  Clock,
} from "lucide-react";
import sanitizeHtml from "../../shared/lib/sanitizeHtml";
import MathRenderer from "../../shared/components/MathRenderer";
import PassagePanel from "../../shared/components/PassagePanel";
import QuestionDirections from "../../shared/components/QuestionDirections";
import { renderClozeBlanks } from "@trstprep/shared-config";
import { apiClient } from "../../shared/lib/dataService";
import {
  getAttemptQuestionType,
  isAttemptAnswerBlank,
  matchesTypedAnswer,
} from "../../shared/utils/attemptAnswers.js";
import {
  readReviewNavigation,
  withResultAttempt,
} from "../../shared/utils/resultNavigation.js";

function extractOptionText(option) {
  if (option === null || option === undefined) return "";
  if (typeof option === "string" || typeof option === "number") {
    return String(option);
  }
  if (typeof option === "object") {
    return String(
      option.text ?? option.en ?? option.label ?? option.value ?? "",
    );
  }
  return String(option);
}

function normalizeReviewOptions(options) {
  if (Array.isArray(options)) return options;
  if (options && Array.isArray(options.en)) return options.en;
  return [];
}

function resolveSingleOptionIndex(raw, options, optionIds) {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw >= 0 && raw < options.length ? raw : null;
  }
  const str = String(raw).trim();
  if (!str) return null;

  // Match optionIds array first (UUIDs / opaque IDs)
  if (Array.isArray(optionIds) && optionIds.length > 0) {
    const idIdx = optionIds.findIndex((id) => id != null && String(id) === str);
    if (idIdx >= 0) return idIdx;
  }

  // Match option object ID
  const objIdIdx = options.findIndex(
    (opt) =>
      opt &&
      typeof opt === "object" &&
      opt.id != null &&
      String(opt.id) === str,
  );
  if (objIdIdx >= 0) return objIdIdx;

  // Integer index string
  if (/^\d+$/.test(str)) {
    const num = Number.parseInt(str, 10);
    if (num >= 0 && num < options.length) return num;
  }

  // Single letter A-Z
  if (/^[A-Za-z]$/.test(str)) {
    const letterIdx = str.toUpperCase().charCodeAt(0) - 65;
    if (letterIdx >= 0 && letterIdx < options.length) return letterIdx;
  }

  // Match option text/key/value
  const textIdx = options.findIndex((opt) => {
    if (opt === null || opt === undefined) return false;
    if (typeof opt === "string" || typeof opt === "number") {
      return String(opt).trim() === str;
    }
    return (
      String(opt.text ?? "").trim() === str ||
      String(opt.en ?? "").trim() === str ||
      String(opt.key ?? "")
        .trim()
        .toUpperCase() === str.toUpperCase() ||
      String(opt.value ?? "").trim() === str
    );
  });
  return textIdx >= 0 ? textIdx : null;
}

function resolveOptionIndices(raw, question) {
  const options = normalizeReviewOptions(question?.options);
  const optionIds = Array.isArray(question?.optionIds)
    ? question.optionIds
    : [];
  if (raw === undefined || raw === null || raw === "") return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const indices = new Set();
  items.forEach((item) => {
    const idx = resolveSingleOptionIndex(item, options, optionIds);
    if (idx !== null) indices.add(idx);
  });
  return Array.from(indices).sort((a, b) => a - b);
}

function resolveCorrectOptionIndices(question) {
  const options = normalizeReviewOptions(question?.options);
  const optionIds = Array.isArray(question?.optionIds)
    ? question.optionIds
    : [];

  if (
    Array.isArray(question?.correctOptionIds) &&
    question.correctOptionIds.length > 0
  ) {
    const fromIds = resolveOptionIndices(question.correctOptionIds, {
      options,
      optionIds,
    });
    if (fromIds.length > 0) return fromIds;
  }

  const explicitFlagged = options.reduce((acc, opt, idx) => {
    if (
      opt &&
      typeof opt === "object" &&
      (opt.isCorrect === true ||
        opt.is_correct === true ||
        opt.correct === true)
    ) {
      acc.push(idx);
    }
    return acc;
  }, []);
  if (explicitFlagged.length > 0) return explicitFlagged;

  const rawCorrect =
    question?.correctOption ??
    question?.correct_option ??
    question?.correct_option_id ??
    question?.correctOptionId ??
    question?.correctAnswer ??
    question?.correct_answer ??
    question?.correct ??
    question?.answer;

  return resolveOptionIndices(rawCorrect, { options, optionIds });
}

function resolveSelectedOptionIndices(userAnswer, question) {
  if (!userAnswer) return [];
  const options = normalizeReviewOptions(question?.options);
  const optionIds = Array.isArray(question?.optionIds)
    ? question.optionIds
    : [];

  if (
    Array.isArray(userAnswer.selectedOptionIds) &&
    userAnswer.selectedOptionIds.length > 0
  ) {
    const fromIds = resolveOptionIndices(userAnswer.selectedOptionIds, {
      options,
      optionIds,
    });
    if (fromIds.length > 0) return fromIds;
  }

  if (
    userAnswer.selectedOptionId != null &&
    userAnswer.selectedOptionId !== ""
  ) {
    const fromId = resolveOptionIndices(userAnswer.selectedOptionId, {
      options,
      optionIds,
    });
    if (fromId.length > 0) return fromId;
  }

  return resolveOptionIndices(userAnswer.selectedOption, {
    options,
    optionIds,
  });
}

function isReviewEntrySkipped(answer, question) {
  if (!answer) return true;
  if (
    Array.isArray(answer.selectedOptionIds) &&
    answer.selectedOptionIds.length > 0
  ) {
    return false;
  }
  if (
    answer.selectedOptionId !== undefined &&
    answer.selectedOptionId !== null &&
    String(answer.selectedOptionId).trim() !== ""
  ) {
    return false;
  }
  return isAttemptAnswerBlank(question, answer.selectedOption);
}

function evaluateReviewAnswer(
  question,
  rawUserAnswer,
  rawCorrect,
  serverIsCorrect,
) {
  const skipped = isReviewEntrySkipped(rawUserAnswer, question);
  if (skipped) return false;

  if (typeof serverIsCorrect === "boolean") {
    return serverIsCorrect;
  }

  const typedMatch = matchesTypedAnswer(
    question,
    rawUserAnswer?.selectedOption,
    rawCorrect,
  );
  if (typedMatch !== null) return typedMatch;

  const selectedIndices = resolveSelectedOptionIndices(rawUserAnswer, question);
  const correctIndices = resolveCorrectOptionIndices(question);
  if (selectedIndices.length === 0 || correctIndices.length === 0) {
    return false;
  }
  return (
    selectedIndices.length === correctIndices.length &&
    selectedIndices.every((idx, pos) => idx === correctIndices[pos])
  );
}

function formatTypedAnswerValue(value) {
  if (value === undefined || value === null) return "—";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

export default function TestReview() {
  const navigate = useNavigate();
  const location = useLocation();
  const { testId, seriesSlug } = useParams();
  const seriesId = seriesSlug || location.state?.seriesId || "pyp";
  const reviewNav = useMemo(
    () => readReviewNavigation(location.search, location.state),
    [location.search, location.state],
  );
  const attemptId = reviewNav.attemptId;
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [showPalette, setShowPalette] = useState(false);
  const [testData, setTestData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [interactiveMode, setInteractiveMode] = useState(false);
  const [userReSolveAnswers, setUserReSolveAnswers] = useState({});
  const [activeFilter, setActiveFilter] = useState(["all"]);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const filterMenuRef = useRef(null);

  useEffect(() => {
    if (!filterMenuOpen) return;
    const handleClickOutside = (e) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(e.target)) {
        setFilterMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [filterMenuOpen]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchTestData = async () => {
      if (location.state?.testData) {
        setTestData(location.state.testData);
        setLoading(false);
        return;
      }

      if (reviewNav.invalid) {
        setError("Invalid attempt reference.");
        setLoading(false);
        return;
      }

      if (testId) {
        try {
          const endpoint = attemptId
            ? `/api/tests/${encodeURIComponent(testId)}/result/${encodeURIComponent(attemptId)}`
            : `/api/tests/${encodeURIComponent(testId)}/result`;
          const response = await apiClient.get(endpoint, {
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          if (response.data?.data) {
            const rawData = response.data.data;
            const questions = (rawData.questions || []).map((q, idx) => {
              const rawCorrect =
                q.correctOption ??
                q.correct_option ??
                q.correct_option_id ??
                q.correctOptionId ??
                q.correctAnswer ??
                q.correct_answer ??
                q.correct ??
                q.answer;
              return {
                id: q.id || q._id || idx,
                question: q.text || q.questionText || q.question || "",
                type: getAttemptQuestionType(q),
                questionType: q.questionType ?? q.question_type ?? q.type,
                passage: q.passage ?? q.passageText ?? null,
                passageHi: q.passageHi ?? q.passage_hi ?? null,
                passageTitle: q.passageTitle ?? null,
                passageId: q.passageId ?? q.passage_id ?? null,
                directions: q.directions ?? null,
                directionsHi: q.directionsHi ?? q.directions_hi ?? null,
                options: q.options || [],
                optionIds: Array.isArray(q.optionIds) ? q.optionIds : [],
                correctOption: rawCorrect,
                correctOptionId:
                  q.correctOptionId ?? q.correct_option_id ?? null,
                correctOptionIds: Array.isArray(q.correctOptionIds)
                  ? q.correctOptionIds
                  : Array.isArray(q.correct_option_ids)
                    ? q.correct_option_ids
                    : [],
                correctAnswer: rawCorrect,
                explanation: q.explanation || "",
                section: q.section || q.subject || "General",
                difficulty: q.difficulty || "Medium",
                topic: q.topic || "General",
                communityStats: q.communityStats || null,
                correctMarks:
                  q.marks !== undefined && q.marks !== null && !isNaN(q.marks)
                    ? Number(q.marks)
                    : (rawData.marksPerQuestion ?? rawData.positiveMarks ?? 2),
                negativeMarks:
                  q.negativeMarks !== undefined &&
                  q.negativeMarks !== null &&
                  !isNaN(q.negativeMarks)
                    ? Number(q.negativeMarks)
                    : (rawData.negativeMarks ?? 0.5),
              };
            });
            const userAnswers = (rawData.questions || []).map((q, idx) => {
              const normalizedQ = questions[idx];
              const ans =
                q.userAnswer ??
                q.selectedOption ??
                q.user_answer ??
                q.userChoice;
              const selectedOptionId =
                q.selectedOptionId ?? q.selected_option_id ?? null;
              const selectedOptionIds = Array.isArray(q.selectedOptionIds)
                ? q.selectedOptionIds
                : Array.isArray(q.selected_option_ids)
                  ? q.selected_option_ids
                  : [];
              const answerRecord = {
                selectedOption: isAttemptAnswerBlank(normalizedQ, ans)
                  ? null
                  : ans,
                selectedOptionId,
                selectedOptionIds,
              };
              const isSkipped = isReviewEntrySkipped(answerRecord, normalizedQ);
              const serverIsCorrect =
                typeof q.isCorrect === "boolean"
                  ? q.isCorrect
                  : typeof q.is_correct === "boolean"
                    ? q.is_correct
                    : undefined;
              return {
                selectedOption: isSkipped ? null : answerRecord.selectedOption,
                selectedOptionId: isSkipped ? null : selectedOptionId,
                selectedOptionIds: isSkipped ? [] : selectedOptionIds,
                isCorrect: evaluateReviewAnswer(
                  normalizedQ,
                  answerRecord,
                  normalizedQ.correctOption,
                  serverIsCorrect,
                ),
                timeSpent: q.timeTaken || q.timeSpent || 0,
              };
            });
            setTestData({
              testTitle: rawData.testTitle || "Test Review",
              questions,
              userAnswers,
            });
          } else {
            setError("Result data not found");
          }
        } catch (err) {
          if (err.name !== "AbortError") {
            logger.error("Failed to fetch test review data:", err);
            setError("Failed to fetch test review data");
          }
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      } else {
        navigate("/dashboard");
      }
    };

    fetchTestData();
    return () => controller.abort();
  }, [location, navigate, testId, attemptId, reviewNav.invalid]);

  const questions = useMemo(() => testData?.questions || [], [testData]);
  const userAnswers = useMemo(() => testData?.userAnswers || [], [testData]);

  const activeFilterKeys = useMemo(() => {
    if (Array.isArray(activeFilter)) {
      return activeFilter.length === 0 ? ["all"] : activeFilter;
    }
    if (
      typeof activeFilter === "string" &&
      activeFilter &&
      activeFilter !== "all"
    ) {
      if (activeFilter === "incorrect") return ["wrong"];
      if (activeFilter === "skipped") return ["unattempted"];
      return [activeFilter];
    }
    return ["all"];
  }, [activeFilter]);

  const isAllFilterSelected = activeFilterKeys.includes("all");
  const isFilterActive = !isAllFilterSelected && activeFilterKeys.length > 0;

  const handleToggleFilter = (key) => {
    if (key === "all") {
      setActiveFilter(["all"]);
      return;
    }

    let updated;
    if (activeFilterKeys.includes(key)) {
      updated = activeFilterKeys.filter((k) => k !== key && k !== "all");
      if (updated.length === 0) {
        updated = ["all"];
      }
    } else {
      updated = [...activeFilterKeys.filter((k) => k !== "all"), key];
    }
    setActiveFilter(updated);
  };

  const filteredQuestionIndices = useMemo(() => {
    return questions
      .map((_, idx) => idx)
      .filter((idx) => {
        const ans = userAnswers[idx];
        const isSkipped = isReviewEntrySkipped(ans, questions[idx]);
        const isCorrect = Boolean(ans?.isCorrect);
        const isWrong = !isCorrect && !isSkipped;

        if (isAllFilterSelected) return true;

        return activeFilterKeys.some((filterKey) => {
          if (filterKey === "all") return true;
          if (filterKey === "correct") return isCorrect;
          if (filterKey === "incorrect" || filterKey === "wrong")
            return isWrong;
          if (filterKey === "unattempted" || filterKey === "skipped")
            return isSkipped;
          if (filterKey === "attempted") return !isSkipped;
          return false;
        });
      });
  }, [questions, userAnswers, activeFilterKeys, isAllFilterSelected]);

  const reviewFilterOptions = useMemo(() => {
    let attempted = 0;
    let wrong = 0;
    let skipped = 0;
    let correct = 0;
    questions.forEach((q, idx) => {
      const a = userAnswers[idx];
      const isSkipped = isReviewEntrySkipped(a, q);
      if (isSkipped) {
        skipped++;
      } else {
        attempted++;
        if (a?.isCorrect) correct++;
        else wrong++;
      }
    });
    return [
      {
        key: "all",
        label: "All Questions",
        count: questions.length,
        emoji: "🎛️",
      },
      {
        key: "attempted",
        label: "Attempted",
        count: attempted,
        emoji: "⚡",
      },
      {
        key: "wrong",
        label: "Wrong",
        count: wrong,
        emoji: "❌",
      },
      {
        key: "unattempted",
        label: "Skipped",
        count: skipped,
        emoji: "⏸️",
      },
      {
        key: "correct",
        label: "Correct",
        count: correct,
        emoji: "✅",
      },
    ];
  }, [questions, userAnswers]);

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading Solution & Review"
        className="flex flex-col h-screen bg-slate-50 dark:bg-gray-900 fixed inset-0 z-50"
      >
        <span className="sr-only">Loading Solution &amp; Review...</span>

        {/* Top Header Skeleton */}
        <header className="bg-slate-900 text-white border-b border-slate-800 h-16 flex items-center justify-between px-4 sm:px-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              aria-hidden="true"
              className="w-8 h-8 rounded-lg skeleton-enhanced opacity-25 dark:opacity-80 shrink-0"
            />
            <div className="space-y-1.5 min-w-0">
              <div
                aria-hidden="true"
                className="h-4 w-44 sm:w-64 rounded skeleton-enhanced opacity-25 dark:opacity-80"
              />
              <div
                aria-hidden="true"
                className="h-2.5 w-36 rounded skeleton-enhanced opacity-20 dark:opacity-70 hidden sm:block"
              />
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <div
              aria-hidden="true"
              className="h-8 w-28 rounded-xl skeleton-enhanced opacity-25 dark:opacity-80"
            />
            <div
              aria-hidden="true"
              className="h-8 w-24 rounded-xl skeleton-enhanced opacity-25 dark:opacity-80 hidden sm:block"
            />
            <div
              aria-hidden="true"
              className="h-8 w-24 rounded-xl skeleton-enhanced opacity-25 dark:opacity-80 hidden lg:block"
            />
          </div>
        </header>

        {/* Sub-header Filter Tabs Skeleton */}
        <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 overflow-hidden py-0.5">
            {[1, 2, 3, 4].map((tab) => (
              <div
                key={tab}
                aria-hidden="true"
                className="h-7 w-24 rounded-lg skeleton-enhanced shrink-0"
              />
            ))}
          </div>
          <div
            aria-hidden="true"
            className="h-4 w-28 rounded skeleton-enhanced hidden sm:block"
          />
        </div>

        {/* Main Content + Navigator Sidebar */}
        <div className="flex flex-1 overflow-hidden relative">
          <div className="flex-1 flex flex-col bg-slate-50 dark:bg-gray-900 overflow-hidden w-full">
            {/* Section Banner Skeleton */}
            <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 sm:px-8 py-2.5 flex justify-between items-center">
              <div
                aria-hidden="true"
                className="h-5 w-36 rounded-md skeleton-enhanced"
              />
              <div className="flex items-center gap-2">
                <div
                  aria-hidden="true"
                  className="h-6 w-28 rounded-lg skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-7 w-7 rounded-lg skeleton-enhanced"
                />
              </div>
            </div>

            {/* Question & Solution Body Skeleton */}
            <div className="p-4 sm:p-8 flex-1 overflow-hidden">
              <div className="w-full max-w-none space-y-6">
                <div className="flex items-center gap-3 bg-white dark:bg-gray-800 p-4 rounded-2xl border border-gray-200 dark:border-gray-700">
                  <div
                    aria-hidden="true"
                    className="w-10 h-10 rounded-xl skeleton-enhanced shrink-0"
                  />
                  <div className="space-y-1.5 flex-1">
                    <div
                      aria-hidden="true"
                      className="h-3 w-32 rounded skeleton-enhanced"
                    />
                    <div
                      aria-hidden="true"
                      className="h-5 w-44 rounded-full skeleton-enhanced"
                    />
                  </div>
                </div>

                <div className="bg-white dark:bg-gray-800 p-5 sm:p-6 rounded-2xl border border-gray-200 dark:border-gray-700 space-y-2.5">
                  <div
                    aria-hidden="true"
                    className="h-5 w-full rounded skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-5 w-5/6 rounded skeleton-enhanced"
                  />
                </div>

                <div className="space-y-3">
                  {[1, 2, 3, 4].map((opt) => (
                    <div
                      key={opt}
                      className="p-4 rounded-2xl border-2 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 flex items-center gap-3.5"
                    >
                      <div
                        aria-hidden="true"
                        className="w-8 h-8 rounded-xl skeleton-enhanced shrink-0"
                      />
                      <div
                        aria-hidden="true"
                        className="h-4 flex-1 max-w-md rounded skeleton-enhanced"
                      />
                    </div>
                  ))}
                </div>

                <div className="bg-indigo-50/70 dark:bg-indigo-900/20 border border-indigo-200/80 dark:border-indigo-800/60 p-5 sm:p-6 rounded-2xl space-y-2.5">
                  <div
                    aria-hidden="true"
                    className="h-5 w-52 rounded skeleton-enhanced"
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
            </div>

            {/* Navigation Footer Skeleton */}
            <div className="border-t border-gray-200 dark:border-gray-700 p-4 bg-white dark:bg-gray-800 flex justify-between items-center shrink-0">
              <div
                aria-hidden="true"
                className="h-10 w-40 rounded-xl skeleton-enhanced"
              />
              <div
                aria-hidden="true"
                className="h-10 w-40 rounded-xl skeleton-enhanced"
              />
            </div>
          </div>

          {/* Navigator Sidebar Skeleton */}
          <aside className="hidden md:block w-80 border-l border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 space-y-4 shrink-0">
            <div className="border-b border-gray-100 dark:border-gray-700 pb-3">
              <div
                aria-hidden="true"
                className="h-4 w-40 rounded skeleton-enhanced"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[1, 2, 3].map((legend) => (
                <div
                  key={legend}
                  aria-hidden="true"
                  className="h-4 rounded skeleton-enhanced"
                />
              ))}
            </div>
            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: 25 }).map((_, idx) => (
                <div
                  key={idx}
                  aria-hidden="true"
                  className="h-9 rounded-xl skeleton-enhanced"
                />
              ))}
            </div>
          </aside>
        </div>
      </div>
    );
  }

  if (error || !testData || questions.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-gray-900">
        <div className="text-center bg-white dark:bg-gray-800 p-8 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-700 max-w-md">
          <p className="text-rose-600 dark:text-rose-400 font-bold mb-4">
            {error || "Test data not available."}
          </p>
          <button
            onClick={() => navigate("/dashboard")}
            className="px-4 py-2 bg-indigo-600 text-white rounded-xl font-bold text-sm"
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const currentQuestion = questions[currentQuestionIndex] || questions[0];
  const currentQuestionType = getAttemptQuestionType(currentQuestion);
  const currentOptions = normalizeReviewOptions(currentQuestion?.options);
  const userAnswer = userAnswers[currentQuestionIndex];
  const questionTimeSpent = userAnswer?.timeSpent || 0;
  const isOriginalCorrect = Boolean(userAnswer?.isCorrect);
  const isOriginalSkipped = isReviewEntrySkipped(userAnswer, currentQuestion);
  const selectedOptionIndices = resolveSelectedOptionIndices(
    userAnswer,
    currentQuestion,
  );
  const correctOptionIndices = resolveCorrectOptionIndices(currentQuestion);
  const currentResolveChoice = userReSolveAnswers[currentQuestionIndex];
  const currentResolveIndices = Array.isArray(currentResolveChoice)
    ? currentResolveChoice
    : currentResolveChoice !== undefined
      ? [currentResolveChoice]
      : [];
  const hasResolveSelection = currentResolveIndices.length > 0;
  const isResolveAllCorrect =
    hasResolveSelection &&
    correctOptionIndices.length > 0 &&
    currentResolveIndices.length === correctOptionIndices.length &&
    [...currentResolveIndices]
      .sort((a, b) => a - b)
      .every((idx, pos) => idx === correctOptionIndices[pos]);
  const rawCorrectOpt =
    currentQuestion?.correctOption ??
    currentQuestion?.correctAnswer ??
    currentQuestion?.correct_option ??
    currentQuestion?.correct;

  const handlePrevious = () => {
    if (currentQuestionIndex > 0) {
      setCurrentQuestionIndex(currentQuestionIndex - 1);
    }
  };

  const handleNext = () => {
    if (currentQuestionIndex < questions.length - 1) {
      setCurrentQuestionIndex(currentQuestionIndex + 1);
    }
  };

  const handleQuestionSelect = (index) => {
    setCurrentQuestionIndex(index);
    setShowPalette(false);
  };

  const handleReSolveOption = (optIndex) => {
    setUserReSolveAnswers((prev) => {
      if (currentQuestionType === "msq") {
        const existing = Array.isArray(prev[currentQuestionIndex])
          ? prev[currentQuestionIndex]
          : [];
        const updated = existing.includes(optIndex)
          ? existing.filter((i) => i !== optIndex)
          : [...existing, optIndex];
        return {
          ...prev,
          [currentQuestionIndex]: updated,
        };
      }
      return {
        ...prev,
        [currentQuestionIndex]: optIndex,
      };
    });
  };

  const getQuestionStatus = (index) => {
    const answer = userAnswers[index];
    if (isReviewEntrySkipped(answer, questions[index])) return "not-answered";
    return answer.isCorrect ? "correct" : "incorrect";
  };

  const getStatusColor = (status) => {
    if (status === "correct") return "bg-emerald-500 text-white";
    if (status === "incorrect") return "bg-rose-500 text-white";
    return "bg-slate-200 dark:bg-gray-700 text-slate-700 dark:text-gray-200";
  };

  return (
    <div className="flex flex-col h-screen bg-slate-50 dark:bg-gray-900 fixed inset-0 z-50 print:relative print:h-auto print:inset-auto print:bg-white print:text-black print:overflow-visible">
      {/* ═══ PRINTABLE DOCUMENT VIEW (Only rendered during window.print()) ═══ */}
      <div className="hidden print:block p-8 bg-white text-black font-sans w-full">
        <div className="border-b-2 border-black pb-4 mb-6">
          <div className="flex justify-between items-center">
            <div>
              <h1 className="text-2xl font-black">
                {testData?.testTitle || "Test Paper & Solutions"}
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Trstprep Comprehensive Answer Key & Solution Paper
              </p>
            </div>
            <div className="text-right text-xs">
              <div className="font-bold">
                Score: {testData?.score ?? 0} / {testData?.totalMarks ?? 0}
              </div>
              <div className="text-gray-600">
                Rank: #{testData?.rank ?? 1} /{" "}
                {testData?.totalParticipants ?? 1} | Accuracy:{" "}
                {Math.round(testData?.accuracy ?? 0)}%
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          {questions.map((q, idx) => {
            const uAns = userAnswers[idx];
            return (
              <div
                key={q.id || idx}
                className="break-inside-avoid border-b border-gray-300 pb-5 mb-5"
              >
                <div className="flex justify-between items-center text-xs font-bold text-gray-700 mb-2">
                  <span>
                    Question {idx + 1} • {q.section || "General"}
                  </span>
                  <span>
                    +{q.correctMarks ?? 2} / -{q.negativeMarks ?? 0} marks
                    {q.communityStats?.attempts > 0 &&
                      ` • ${q.communityStats.correctPercentage}% answered correctly`}
                  </span>
                </div>
                {(q.passage || q.passageText) && (
                  <PassagePanel
                    passage={q.passage ?? q.passageText}
                    passageHi={q.passageHi ?? q.passage_hi}
                    title={q.passageTitle}
                    defaultOpen
                    collapsible={false}
                    className="mb-3"
                  />
                )}
                <QuestionDirections
                  directions={q.directions}
                  directionsHi={q.directionsHi ?? q.directions_hi}
                  className="mb-3"
                />
                <div className="text-sm font-medium text-gray-900 mb-3">
                  <MathRenderer
                    content={renderClozeBlanks(
                      q.question || q.text || q.questionText || "",
                    )}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 mb-3 text-xs">
                  {normalizeReviewOptions(q.options).map((opt, optIdx) => {
                    const qCorrectIndices = resolveCorrectOptionIndices(q);
                    const qSelectedIndices = resolveSelectedOptionIndices(
                      uAns,
                      q,
                    );
                    const isCorrect = qCorrectIndices.includes(optIdx);
                    const isUserSelected = qSelectedIndices.includes(optIdx);
                    return (
                      <div
                        key={optIdx}
                        className={`p-2 rounded border ${
                          isCorrect
                            ? "border-green-600 bg-green-50 font-bold text-green-900"
                            : isUserSelected
                              ? "border-rose-500 bg-rose-50 text-rose-900 font-medium"
                              : "border-gray-200 bg-gray-50 text-gray-800"
                        }`}
                      >
                        <span className="font-bold mr-1.5">
                          {String.fromCharCode(65 + optIdx)}.
                        </span>
                        {extractOptionText(opt)}
                        {isCorrect && " ✓ (Correct Answer)"}
                        {isUserSelected && !isCorrect && " ✗ (Your Selection)"}
                      </div>
                    );
                  })}
                  {normalizeReviewOptions(q.options).length === 0 && (
                    <div className="col-span-2 p-2 rounded border border-gray-200 bg-gray-50 text-gray-800 flex flex-wrap gap-4">
                      <span>
                        <strong>Your Answer:</strong>{" "}
                        {isReviewEntrySkipped(uAns, q)
                          ? "Unattempted"
                          : formatTypedAnswerValue(uAns?.selectedOption)}
                      </span>
                      <span>
                        <strong>Correct Answer:</strong>{" "}
                        {formatTypedAnswerValue(
                          q.correctOption ?? q.correctAnswer,
                        )}
                      </span>
                    </div>
                  )}
                </div>
                {q.explanation && (
                  <div className="bg-gray-50 border border-gray-200 rounded p-2.5 text-xs text-gray-800">
                    <span className="font-bold">Explanation: </span>
                    <MathRenderer content={q.explanation} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ═══ INTERACTIVE SCREEN VIEW (Hidden during print) ═══ */}
      <div className="flex flex-col flex-1 h-full overflow-hidden print:hidden">
        {/* ═══ TOP HEADER ═══ */}
        <header className="bg-slate-900 text-white border-b border-slate-800 h-16 flex items-center justify-between px-4 sm:px-6 shadow-md select-none z-30">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-600/30 border border-indigo-400/40 flex items-center justify-center text-indigo-300 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1
                className="font-extrabold text-sm sm:text-base text-white truncate max-w-[200px] sm:max-w-md"
                title={testData.testTitle || "Solutions & Review"}
              >
                {testData.testTitle || "Solutions & Review"}
              </h1>
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider hidden sm:block">
                Detailed Answer Key & Explanations
              </p>
            </div>
          </div>

          {/* Top Controls */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Interactive Re-solve Mode Toggle Button */}
            <button
              onClick={() => setInteractiveMode(!interactiveMode)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs ${
                interactiveMode
                  ? "bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-emerald-500/20"
                  : "bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
              }`}
            >
              <RotateCcw
                className={`w-3.5 h-3.5 ${interactiveMode ? "animate-spin-once" : ""}`}
              />
              <span>{interactiveMode ? "Re-solve: ON" : "Re-solve Mode"}</span>
            </button>

            {/* Print / Save PDF Button */}
            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-3 py-1.5 rounded-xl font-bold text-xs shadow-xs transition cursor-pointer"
              title="Export full test paper with questions, answers, and solutions as PDF"
            >
              <Printer className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">Print / Save PDF</span>
            </button>

            {/* Results Link */}
            <button
              onClick={() => {
                if (seriesId && testId) {
                  navigate(
                    withResultAttempt(
                      `/${encodeURIComponent(seriesId)}/tests/${encodeURIComponent(testId)}/result`,
                      attemptId,
                    ),
                    {
                      state: { attemptId },
                    },
                  );
                } else {
                  navigate(-1);
                }
              }}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-3 py-1.5 rounded-xl font-bold text-xs shadow-xs transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Back to Result</span>
            </button>

            {/* Dashboard Link */}
            <button
              onClick={() => navigate("/dashboard")}
              className="hidden lg:flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-xl font-bold text-xs shadow-xs transition"
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </button>

            {/* Mobile Palette Toggle */}
            <button
              onClick={() => setShowPalette(!showPalette)}
              className="md:hidden p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-xl"
              aria-label="Toggle Question Grid"
            >
              <LayoutGrid className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* ═══ SUB-HEADER / FILTER BAR ═══ */}
        <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {[
              { id: "all", label: `All (${questions.length})` },
              {
                id: "correct",
                label: `Correct (${userAnswers.filter((a) => a.isCorrect).length})`,
                color:
                  "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800",
              },
              {
                id: "incorrect",
                label: `Incorrect (${userAnswers.filter((a) => !a.isCorrect && a.selectedOption !== null && a.selectedOption !== undefined).length})`,
                color:
                  "text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-800",
              },
              {
                id: "unattempted",
                label: `Unattempted (${userAnswers.filter((a) => a.selectedOption === null || a.selectedOption === undefined).length})`,
                color:
                  "text-slate-700 dark:text-gray-200 bg-slate-50 dark:bg-gray-900 border-slate-200 dark:border-gray-700",
              },
            ].map((filter) => {
              const isSelected =
                filter.id === "all"
                  ? isAllFilterSelected
                  : activeFilterKeys.includes(filter.id);
              return (
                <button
                  key={filter.id}
                  onClick={() => handleToggleFilter(filter.id)}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                    isSelected
                      ? "bg-slate-900 border-slate-900 text-white shadow-xs"
                      : `hover:bg-gray-50 dark:hover:bg-gray-700 ${filter.color || "border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"}`
                  }`}
                >
                  {filter.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {userAnswers.some((a) => {
              const q = questions.find(
                (item) => String(item.id || item._id) === String(a.questionId),
              );
              return !a.isCorrect && !isReviewEntrySkipped(a, q);
            }) && (
              <button
                onClick={() =>
                  navigate(`/practice?mode=mistakes&testId=${testId}`)
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-black transition shadow-xs cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Re-Practice Mistakes →
              </button>
            )}
            <span className="text-xs font-bold text-gray-500 dark:text-gray-400 hidden sm:inline">
              Question {currentQuestionIndex + 1} of {questions.length}
            </span>
          </div>
        </div>

        <div className="flex flex-1 overflow-hidden relative">
          {/* ═══ MAIN QUESTION CONTAINER ═══ */}
          <div className="flex-1 flex flex-col bg-slate-50 dark:bg-gray-900 overflow-y-auto relative w-full">
            {/* Section Banner */}
            <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 sm:px-8 py-2.5 flex justify-between items-center text-xs sm:text-sm">
              <div className="font-bold text-gray-700 dark:text-gray-300 flex items-center gap-2">
                <span className="text-gray-400 dark:text-gray-500 uppercase text-[10px] tracking-wider">
                  Section:
                </span>
                <span className="text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-2 py-0.5 rounded-md border border-indigo-100 dark:border-indigo-800/60 font-extrabold">
                  {currentQuestion.section || "General"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {/* Crowd Accuracy Badge */}
                {currentQuestion.communityStats &&
                  Number(currentQuestion.communityStats.attempts) > 0 && (
                    <div
                      className="flex items-center gap-1.5 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 px-2.5 py-1 rounded-lg text-xs font-bold shadow-2xs"
                      title={`Aggregated from ${currentQuestion.communityStats.attempts} student attempts`}
                    >
                      <Users className="w-3.5 h-3.5 text-indigo-500" />
                      <span>
                        🎯 {currentQuestion.communityStats.correctPercentage}%
                        got this right
                      </span>
                      {currentQuestion.communityStats.averageTimeSeconds && (
                        <span className="text-indigo-400 font-medium border-l border-indigo-200 dark:border-indigo-800 pl-1.5 ml-0.5">
                          Avg:{" "}
                          {currentQuestion.communityStats.averageTimeSeconds}s
                        </span>
                      )}
                    </div>
                  )}

                <div className="flex items-center gap-2 bg-slate-50 dark:bg-gray-900 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-700 shadow-2xs text-xs">
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                    +{currentQuestion.correctMarks ?? 2} marks
                  </span>
                  {Number(currentQuestion.negativeMarks) > 0 && (
                    <>
                      <span className="text-gray-300 dark:text-gray-500">
                        |
                      </span>
                      <span className="text-rose-500 font-bold">
                        -{currentQuestion.negativeMarks} neg
                      </span>
                    </>
                  )}
                </div>

                {/* Filter Option Button on Right Side of Section Row */}
                <div
                  className="relative shrink-0 pl-1.5 sm:pl-2 border-l border-gray-200 dark:border-gray-700 flex items-center"
                  ref={filterMenuRef}
                >
                  <button
                    type="button"
                    data-testid="review-section-filter-btn"
                    onClick={() => setFilterMenuOpen((prev) => !prev)}
                    className={`relative w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg text-xs border transition-all cursor-pointer shadow-xs ${
                      isFilterActive
                        ? "bg-indigo-600 border-indigo-600 text-white shadow-sm"
                        : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-750 text-gray-700 dark:text-gray-200"
                    }`}
                    aria-label="Filter Questions"
                    title={
                      isFilterActive
                        ? `Filtered by: ${activeFilterKeys.join(", ")}`
                        : "Filter Questions"
                    }
                  >
                    <Filter
                      className={`w-3.5 h-3.5 transition-colors ${
                        isFilterActive
                          ? "text-white"
                          : "text-indigo-600 dark:text-indigo-400"
                      }`}
                    />
                    {isFilterActive && (
                      <span className="absolute -top-1 -right-1 min-w-3.5 h-3.5 px-0.5 bg-rose-500 text-white text-[9px] font-black rounded-full flex items-center justify-center ring-1 ring-white dark:ring-gray-900 leading-none">
                        {activeFilterKeys.length}
                      </span>
                    )}
                  </button>

                  {/* Backdrop */}
                  {filterMenuOpen && (
                    <div
                      className="fixed inset-0 bg-slate-900/30 backdrop-blur-2xs z-40 animate-in fade-in duration-150"
                      onClick={() => setFilterMenuOpen(false)}
                    />
                  )}

                  {/* Filter Dropdown Popover (Opens downwards below filter button) */}
                  {filterMenuOpen && (
                    <div
                      data-testid="review-section-filter-menu"
                      className="absolute right-0 top-full mt-1.5 w-[calc(100vw-32px)] max-w-[270px] sm:w-60 bg-white dark:bg-gray-800 rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-700 py-2 sm:py-1.5 z-50 animate-in fade-in slide-in-from-top-2 duration-150"
                      style={{ maxHeight: "min(75vh, 480px)" }}
                    >
                      <div className="px-3.5 py-2 sm:py-1.5 border-b border-gray-100 dark:border-gray-700/80 flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <Filter className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          <span className="text-xs sm:text-[10px] font-black uppercase tracking-wider text-gray-700 dark:text-gray-300">
                            Filter Questions
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {isFilterActive && (
                            <button
                              type="button"
                              onClick={() => handleToggleFilter("all")}
                              className="text-xs sm:text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                            >
                              Reset
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setFilterMenuOpen(false)}
                            className="sm:hidden text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 cursor-pointer"
                            aria-label="Close"
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      {/* Multi-select filter options with checkboxes */}
                      <div className="py-1 max-h-[55vh] sm:max-h-none overflow-y-auto">
                        {reviewFilterOptions.map((opt) => {
                          const isSelected =
                            opt.key === "all"
                              ? isAllFilterSelected
                              : activeFilterKeys.includes(opt.key);
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              data-testid={`review-filter-opt-${opt.key}`}
                              onClick={() => handleToggleFilter(opt.key)}
                              className={`w-full flex items-center justify-between px-3 sm:px-3 py-2 sm:py-1.5 text-xs font-bold transition-colors cursor-pointer text-left ${
                                isSelected
                                  ? "bg-indigo-50/80 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 font-extrabold"
                                  : "text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-750"
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                {/* Checkbox */}
                                <span
                                  className={`w-4 h-4 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
                                    isSelected
                                      ? "bg-indigo-600 border-indigo-600 text-white"
                                      : "border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700"
                                  }`}
                                >
                                  {isSelected && (
                                    <Check className="w-3 h-3 stroke-[3]" />
                                  )}
                                </span>
                                <span className="w-4 text-center leading-none text-sm shrink-0">
                                  {opt.emoji}
                                </span>
                                <span className="truncate">{opt.label}</span>
                              </span>
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ml-1.5 ${
                                  isSelected
                                    ? "bg-indigo-600 text-white"
                                    : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400"
                                }`}
                              >
                                {opt.count}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Done button */}
                      <div className="px-3 pt-1.5 pb-1 border-t border-gray-100 dark:border-gray-700/80 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setFilterMenuOpen(false)}
                          className="w-full py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Question & Solution Body */}
            <div className="p-4 sm:p-8 flex-1 overflow-y-auto">
              <div className="w-full max-w-none space-y-6">
                {/* Question Header & Live Status */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-gray-800 p-4 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-xs">
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-black text-base shadow-sm">
                      Q{currentQuestionIndex + 1}
                    </span>
                    <div>
                      <p className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider flex items-center gap-1">
                        <Eye
                          className="w-3.5 h-3.5 text-indigo-400"
                          aria-hidden="true"
                        />
                        Live Attempt Status
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        {isOriginalSkipped ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-black bg-slate-100 dark:bg-gray-700 text-slate-600 dark:text-gray-400 border border-slate-200 dark:border-gray-700">
                            <HelpCircle className="w-3.5 h-3.5" /> Unattempted
                            during Test
                          </span>
                        ) : isOriginalCorrect ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800">
                            <CheckCircle className="w-3.5 h-3.5" /> Answered
                            Correctly
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-black bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800">
                            <XCircle className="w-3.5 h-3.5" /> Answered
                            Incorrectly
                          </span>
                        )}

                        {/* Time Spent */}
                        {questionTimeSpent > 0 && (
                          <span
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800"
                            title="Time spent on this question"
                          >
                            <Clock className="w-3.5 h-3.5 text-indigo-500" />
                            <span>{questionTimeSpent}s</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {interactiveMode && (
                    <div className="bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-2xs">
                      <RotateCcw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        Interactive Resolve Active — Click options to test
                        yourself!
                      </span>
                    </div>
                  )}
                </div>

                {/* Shared Passage */}
                <PassagePanel
                  key={currentQuestion.passageId ?? "passage"}
                  passage={currentQuestion.passage}
                  passageHi={currentQuestion.passageHi}
                  title={currentQuestion.passageTitle}
                  defaultOpen={false}
                />

                <QuestionDirections
                  directions={currentQuestion.directions}
                  directionsHi={currentQuestion.directionsHi}
                />

                {/* Question Text */}
                <div className="bg-white dark:bg-gray-800 p-5 sm:p-6 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-xs">
                  <div className="text-gray-900 dark:text-white text-base sm:text-lg leading-relaxed font-medium">
                    <MathRenderer
                      text={sanitizeHtml(
                        renderClozeBlanks(currentQuestion.question),
                      )}
                    />
                  </div>
                </div>

                {/* Options Grid / Typed Answer Summary */}
                {currentOptions.length > 0 ? (
                  <div className="space-y-3">
                    {currentOptions.map((option, index) => {
                      const optionLetter = String.fromCharCode(65 + index);
                      const isInitialChoice =
                        selectedOptionIndices.includes(index);
                      const isCurrentReSolve =
                        currentResolveIndices.includes(index);
                      const isCorrectOption =
                        correctOptionIndices.includes(index);

                      let optionClass =
                        "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-indigo-300";
                      let badgeText = null;
                      let badgeColor = "";

                      if (!interactiveMode) {
                        // Standard Review Display
                        if (isCorrectOption && isInitialChoice) {
                          optionClass =
                            "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20 shadow-xs";
                          badgeText = "✓ Your Choice (Correct)";
                          badgeColor =
                            "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800";
                        } else if (isCorrectOption) {
                          optionClass =
                            "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20 shadow-xs";
                          badgeText = "✓ Correct Answer";
                          badgeColor =
                            "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800";
                        } else if (isInitialChoice && !isOriginalCorrect) {
                          optionClass =
                            "border-rose-500 bg-rose-50/70 dark:bg-rose-900/20 shadow-xs";
                          badgeText = "✗ Your Choice (Wrong)";
                          badgeColor =
                            "bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800";
                        }
                      } else {
                        // Interactive Re-solve Mode
                        if (isCorrectOption && hasResolveSelection) {
                          optionClass =
                            "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20";
                        } else if (isCurrentReSolve && !isCorrectOption) {
                          optionClass =
                            "border-rose-500 bg-rose-50/70 dark:bg-rose-900/20";
                        } else if (isCurrentReSolve && isCorrectOption) {
                          optionClass =
                            "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20";
                        }

                        if (isInitialChoice) {
                          badgeText = isCorrectOption
                            ? "Test Choice: ✓ Correct"
                            : "Test Choice: ✗ Incorrect";
                          badgeColor = isCorrectOption
                            ? "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800"
                            : "bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800";
                        }
                      }

                      return (
                        <div
                          key={index}
                          role={interactiveMode ? "radio" : undefined}
                          aria-checked={
                            interactiveMode ? isCurrentReSolve : undefined
                          }
                          tabIndex={interactiveMode ? 0 : undefined}
                          onClick={() =>
                            interactiveMode && handleReSolveOption(index)
                          }
                          onKeyDown={(e) => {
                            if (
                              interactiveMode &&
                              (e.key === "Enter" || e.key === " ")
                            ) {
                              e.preventDefault();
                              handleReSolveOption(index);
                            }
                          }}
                          className={`p-4 rounded-2xl border-2 ${optionClass} transition-all relative ${
                            interactiveMode
                              ? "cursor-pointer active:scale-[0.99]"
                              : "cursor-default"
                          }`}
                        >
                          <div className="flex items-start gap-3.5">
                            <span
                              className={`flex-shrink-0 w-8 h-8 rounded-xl flex items-center justify-center font-bold text-sm ${
                                isCorrectOption &&
                                (!interactiveMode || hasResolveSelection)
                                  ? "bg-emerald-600 text-white"
                                  : isCurrentReSolve && !isCorrectOption
                                    ? "bg-rose-600 text-white"
                                    : isInitialChoice &&
                                        !isOriginalCorrect &&
                                        !interactiveMode
                                      ? "bg-rose-600 text-white"
                                      : "bg-slate-100 dark:bg-gray-700 text-slate-700 dark:text-gray-200"
                              }`}
                            >
                              {optionLetter}
                            </span>

                            <div className="flex-1 min-w-0 pt-0.5 text-gray-900 dark:text-white text-sm sm:text-base font-medium">
                              <MathRenderer
                                text={sanitizeHtml(extractOptionText(option))}
                              />
                            </div>

                            {/* Badges */}
                            <div className="flex flex-col items-end gap-1 flex-shrink-0">
                              {badgeText && (
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-black uppercase tracking-wider ${badgeColor}`}
                                >
                                  {badgeText}
                                </span>
                              )}
                              {interactiveMode && isCurrentReSolve && (
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-black uppercase tracking-wider ${
                                    isCorrectOption
                                      ? "bg-emerald-600 text-white border-emerald-700"
                                      : "bg-rose-600 text-white border-rose-700"
                                  }`}
                                >
                                  {isCorrectOption
                                    ? currentQuestionType === "msq" &&
                                      !isResolveAllCorrect
                                      ? "Correct Option ✓"
                                      : "Now Correct ✓"
                                    : "Now Wrong ✗"}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div
                      className={`p-4 rounded-2xl border-2 ${
                        isOriginalSkipped
                          ? "border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800"
                          : isOriginalCorrect
                            ? "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20"
                            : "border-rose-500 bg-rose-50/70 dark:bg-rose-900/20"
                      }`}
                    >
                      <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider block">
                        Your Answer
                      </span>
                      <span className="text-sm font-bold text-gray-900 dark:text-white mt-1 block">
                        {isOriginalSkipped
                          ? "Unattempted"
                          : formatTypedAnswerValue(userAnswer?.selectedOption)}
                      </span>
                    </div>
                    <div className="p-4 rounded-2xl border-2 border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20">
                      <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider block">
                        Correct Answer
                      </span>
                      <span className="text-sm font-bold text-emerald-900 dark:text-emerald-100 mt-1 block">
                        {formatTypedAnswerValue(rawCorrectOpt)}
                      </span>
                    </div>
                  </div>
                )}

                {/* Detailed Explanation */}
                {currentQuestion.explanation && (
                  <div className="bg-gradient-to-br from-indigo-50/80 to-sky-50/80 dark:from-indigo-900/30 dark:to-sky-900/30 border border-indigo-200/80 dark:border-indigo-800/60 p-5 sm:p-6 rounded-2xl shadow-xs">
                    <h2 className="font-extrabold text-indigo-950 dark:text-indigo-200 text-sm sm:text-base mb-3 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      Detailed Solution & Explanation
                    </h2>
                    <div className="text-gray-800 dark:text-gray-200 text-sm sm:text-base leading-relaxed">
                      <MathRenderer
                        text={sanitizeHtml(currentQuestion.explanation)}
                      />
                    </div>
                  </div>
                )}

                {/* Meta Info */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="bg-white dark:bg-gray-800 p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xs">
                    <span className="text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider block">
                      Difficulty
                    </span>
                    <span className="text-xs font-extrabold text-gray-800 dark:text-gray-200 capitalize mt-0.5 block">
                      {currentQuestion.difficulty || "Medium"}
                    </span>
                  </div>
                  <div className="bg-white dark:bg-gray-800 p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xs">
                    <span className="text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider block">
                      Topic
                    </span>
                    <span
                      className="text-xs font-extrabold text-gray-800 dark:text-gray-200 truncate mt-0.5 block"
                      title={currentQuestion.topic || "General"}
                    >
                      {currentQuestion.topic || "General"}
                    </span>
                  </div>
                  <div className="bg-white dark:bg-gray-800 p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xs col-span-2 sm:col-span-1">
                    <span className="text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider block">
                      Time Spent in Test
                    </span>
                    <span className="text-xs font-extrabold text-gray-800 dark:text-gray-200 mt-0.5 block">
                      {userAnswer?.timeSpent || 0} seconds
                    </span>
                  </div>
                </div>

                {/* Theory Revision Link */}
                <div className="flex items-center justify-between p-3.5 bg-indigo-50/70 dark:bg-indigo-900/30 border border-indigo-100 dark:border-indigo-800/60 rounded-2xl flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-indigo-950 dark:text-indigo-200">
                    <BookOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>
                      Revise{" "}
                      {currentQuestion.topic ||
                        currentQuestion.chapter ||
                        currentQuestion.subject ||
                        "this concept"}{" "}
                      in Study Notes
                    </span>
                  </div>
                  <Link
                    to="/study"
                    className="text-xs font-extrabold text-indigo-700 dark:text-indigo-300 hover:text-indigo-900 dark:hover:text-indigo-200 bg-white dark:bg-gray-800 px-3 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800 shadow-2xs hover:shadow-xs transition-all"
                  >
                    Open Study Material →
                  </Link>
                </div>
              </div>
            </div>

            {/* Navigation Footer */}
            <div className="border-t border-gray-200 dark:border-gray-700 p-4 bg-white dark:bg-gray-800 shadow-[0_-4px_20px_rgba(0,0,0,0.05)]">
              <div className="flex flex-col sm:flex-row gap-3 justify-between items-center w-full max-w-none">
                <button
                  onClick={handlePrevious}
                  disabled={currentQuestionIndex === 0}
                  className="flex-1 sm:flex-none border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 px-6 py-2.5 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-bold transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="inline w-4 h-4 mr-1.5" />
                  Previous Question
                </button>

                <button
                  onClick={handleNext}
                  disabled={currentQuestionIndex === questions.length - 1}
                  className="flex-1 sm:flex-none bg-indigo-600 hover:bg-indigo-500 text-white px-8 py-2.5 rounded-xl text-sm font-bold shadow-md hover:shadow-lg transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Next Question
                  <ChevronRight className="inline w-4 h-4 ml-1.5" />
                </button>
              </div>
            </div>
          </div>

          {/* ═══ PALETTE SIDEBAR ═══ */}
          <div
            className={`w-80 border-l border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 overflow-y-auto p-4 ${showPalette ? "block" : "hidden md:block"}`}
          >
            <div className="flex items-center justify-between mb-4 border-b border-gray-100 dark:border-gray-700 pb-3">
              <h3 className="font-extrabold text-sm text-gray-900 dark:text-white uppercase tracking-wider">
                Question Navigator
              </h3>
              <button
                onClick={() => setShowPalette(false)}
                className="md:hidden p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg"
              >
                <X className="w-5 h-5 text-gray-500 dark:text-gray-400" />
              </button>
            </div>

            {/* Legend */}
            <div className="grid grid-cols-3 gap-2 mb-4 text-[10px] font-bold">
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-md bg-emerald-500"></div>
                <span className="text-gray-600 dark:text-gray-300">
                  Correct
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-md bg-rose-500"></div>
                <span className="text-gray-600 dark:text-gray-300">Wrong</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-md bg-slate-200 dark:bg-gray-700"></div>
                <span className="text-gray-600 dark:text-gray-300">
                  Skipped
                </span>
              </div>
            </div>

            {/* Grid */}
            <div className="grid grid-cols-5 gap-2">
              {filteredQuestionIndices.map((origIndex) => {
                const status = getQuestionStatus(origIndex);
                const isCurrent = origIndex === currentQuestionIndex;

                return (
                  <button
                    key={origIndex}
                    onClick={() => handleQuestionSelect(origIndex)}
                    className={`
                    h-9 rounded-xl font-bold text-xs transition-all
                    ${getStatusColor(status)}
                    ${isCurrent ? "ring-2 ring-indigo-600 ring-offset-2 scale-105 shadow-md" : "hover:scale-105 opacity-90 hover:opacity-100"}`}
                  >
                    {origIndex + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Mobile Palette Overlay */}
        {showPalette && (
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-2xs z-40 md:hidden"
            onClick={() => setShowPalette(false)}
          />
        )}
      </div>
    </div>
  );
}
