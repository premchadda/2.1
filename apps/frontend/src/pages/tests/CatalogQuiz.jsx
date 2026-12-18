import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import MathRenderer from "../../shared/components/MathRenderer";
import { apiClient } from "../../shared/lib/dataService";
import { getErrorMessage } from "../../shared/lib/apiClient.js";

const errorMessage = (error, fallback) => getErrorMessage(error, fallback);
const optionsOf = (question) =>
  Array.isArray(question.options)
    ? question.options
    : (question.options?.en ?? []);
const optionLabel = (option) =>
  typeof option === "object" && option !== null
    ? (option.text ?? option.optionText ?? option.label ?? option.value ?? "")
    : option;

export default function CatalogQuiz() {
  const { quizId } = useParams();
  return <CatalogQuizPlayer key={quizId} quizId={quizId} />;
}

function CatalogQuizPlayer({ quizId }) {
  const endpoint = `/api/tests/quizzes/${encodeURIComponent(quizId)}`;
  const [quiz, setQuiz] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const pending = useRef(false);
  const autoSubmit = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get(endpoint, { signal: controller.signal })
      .then(({ data }) => setQuiz(data.data))
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(errorMessage(failure, "Quiz unavailable"));
      });
    return () => controller.abort();
  }, [endpoint]);

  const start = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const { data } = await apiClient.post(`${endpoint}/attempts`);
      const receivedAt = Date.now();
      const nextAttempt = {
        ...data.data,
        clockOffset:
          (Date.parse(data.data.serverNow) || receivedAt) - receivedAt,
      };
      const key = `catalog-quiz:${nextAttempt.attemptId}`;
      let draft = {};
      try {
        draft = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      } catch {
        /* storage unavailable */
      }
      setAnswers(draft ?? {});
      setAttempt(nextAttempt);
      setNow(Date.now());
    } catch (failure) {
      setError(errorMessage(failure, "Could not start quiz"));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const submit = useCallback(async () => {
    if (!attempt || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const { data } = await apiClient.post(
        `/api/tests/quizzes/attempts/${encodeURIComponent(attempt.attemptId)}/submit`,
        {
          answers: attempt.questions.map((_, index) => answers[index] ?? null),
        },
      );
      try {
        sessionStorage.removeItem(`catalog-quiz:${attempt.attemptId}`);
      } catch {
        /* storage unavailable */
      }
      setResult(data.data);
    } catch (failure) {
      setError(errorMessage(failure, "Could not submit quiz. Try again."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [answers, attempt]);

  useEffect(() => {
    if (!attempt || result) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [attempt, result]);

  const timeLeft = attempt
    ? Math.max(
        0,
        Math.ceil(
          (Date.parse(attempt.deadlineAt) - (now + attempt.clockOffset)) / 1000,
        ),
      )
    : null;
  useEffect(() => {
    if (timeLeft === 0 && !result && !autoSubmit.current) {
      autoSubmit.current = true;
      submit();
    }
  }, [timeLeft, result, submit]);

  useEffect(() => {
    if (!attempt || result) return;
    try {
      sessionStorage.setItem(
        `catalog-quiz:${attempt.attemptId}`,
        JSON.stringify(answers),
      );
    } catch {
      /* storage unavailable */
    }
  }, [answers, attempt, result]);

  const answer = (index, value) =>
    setAnswers((previous) => ({ ...previous, [index]: value }));

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-8 text-gray-900 dark:text-gray-100">
      <Link
        to="/quizzes"
        className="text-sm font-medium text-indigo-600 dark:text-indigo-400"
      >
        All quizzes
      </Link>
      <h1 className="text-2xl font-bold">{quiz?.title ?? "Quiz"}</h1>
      {error && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {error}
        </p>
      )}
      {!quiz && !error && <p role="status">Loading quiz…</p>}
      {quiz && !attempt && (
        <div className="space-y-3">
          {quiz.description && <p>{quiz.description}</p>}
          <p className="text-sm">
            {quiz.questions?.length ?? 0} questions · {quiz.duration} minutes
          </p>
          <button
            type="button"
            onClick={start}
            disabled={busy || !quiz.questions?.length}
            className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Starting…" : "Start Quiz"}
          </button>
        </div>
      )}
      {result && (
        <section className="space-y-3 rounded-xl border p-4 dark:border-gray-700">
          <h2 className="text-lg font-semibold">Quiz Result</h2>
          <p>
            Score {result.score} / {result.totalMarks}
          </p>
          <p className="text-sm">
            {result.correct} correct · {result.wrong} incorrect ·{" "}
            {result.unattempted} skipped
          </p>
        </section>
      )}
      {attempt && !result && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="space-y-4"
        >
          <p className="sticky top-0 rounded-lg bg-gray-100 px-3 py-2 text-sm font-semibold dark:bg-gray-800">
            Time left {Math.floor(timeLeft / 60)}:
            {String(timeLeft % 60).padStart(2, "0")}
          </p>
          {attempt.questions.map((question, index) => {
            const type = question.type?.toLowerCase();
            const written = [
              "numeric",
              "numerical",
              "integer",
              "descriptive",
              "subjective",
            ].includes(type);
            const options = written ? [] : optionsOf(question);
            const multiple = [
              "msq",
              "multi_correct",
              "multiple_correct",
            ].includes(type);
            return (
              <fieldset
                key={question.id ?? index}
                disabled={busy || timeLeft === 0}
                className="space-y-2 rounded-xl border p-4 dark:border-gray-700"
              >
                <legend className="px-1 font-semibold">
                  Question {index + 1}
                </legend>
                <MathRenderer
                  content={
                    question.questionText ??
                    question.questionTextEn ??
                    question.text?.en ??
                    ""
                  }
                />
                {question.directions && (
                  <MathRenderer
                    content={question.directions}
                    className="text-sm"
                  />
                )}
                {question.imageUrl && (
                  <img
                    src={question.imageUrl}
                    alt="Question diagram"
                    className="max-h-64 max-w-full object-contain"
                  />
                )}
                {options.length ? (
                  options.map((option, position) => {
                    const selections = Array.isArray(answers[index])
                      ? answers[index]
                      : [];
                    return (
                      <label
                        key={position}
                        className="flex items-center gap-2 rounded-lg border px-3 py-2 dark:border-gray-700"
                      >
                        <input
                          type={multiple ? "checkbox" : "radio"}
                          name={`question-${index}`}
                          checked={
                            multiple
                              ? selections.includes(position)
                              : answers[index] === position
                          }
                          onChange={(event) =>
                            answer(
                              index,
                              multiple
                                ? event.target.checked
                                  ? [...selections, position]
                                  : selections.filter(
                                      (item) => item !== position,
                                    )
                                : position,
                            )
                          }
                        />
                        <MathRenderer
                          content={String(optionLabel(option) ?? "")}
                        />
                      </label>
                    );
                  })
                ) : (
                  <input
                    aria-label={`Answer to question ${index + 1}`}
                    value={answers[index] ?? ""}
                    onChange={(event) => answer(index, event.target.value)}
                    className="w-full rounded-lg border px-3 py-2 dark:border-gray-700 dark:bg-gray-900"
                  />
                )}
              </fieldset>
            );
          })}
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Submitting…" : "Submit Quiz"}
          </button>
        </form>
      )}
    </main>
  );
}
