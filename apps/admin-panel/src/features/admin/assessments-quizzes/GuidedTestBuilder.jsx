import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarClock, ClipboardList, Sparkles } from "lucide-react";
import { adminAPI, apiClient } from "../../../shared/lib/dataService";
import {
  getCategoryPathLabel,
  isTestCategoryEligible,
  resolveTestCategoryTabId,
} from "../../../shared/utils/categoryHelpers";
import {
  flattenCategories,
  getEntityId,
} from "../../../shared/utils/questionHelpers";
import { getStagesForSeries } from "./components/seriesStageScope";

const formatChoices = [
  ["full", "Full mock"],
  ["mini", "Mini mock"],
  ["sectional", "Sectional"],
  ["module", "Module"],
  ["topic", "Topic test"],
  ["custom", "Custom"],
];
const intId = (value) =>
  Number.isInteger(Number(value)) &&
  Number(value) > 0 &&
  Number(value) <= 2147483647;
const id = (item) => String(item?.id ?? getEntityId(item) ?? "");
const hasScorableKey = (question, optionCount) => {
  const ids = question.correctOptionIds ?? question.correct_option_ids;
  if (Array.isArray(ids) && ids.length) {
    const optionIds = question.optionIds ?? question.option_ids;
    return (
      ids.length === 1 &&
      Array.isArray(optionIds) &&
      optionIds.indexOf(ids[0]) >= 0 &&
      optionIds.indexOf(ids[0]) < optionCount
    );
  }
  const raw =
    question.correctOption ??
    question.correct_option ??
    question.correctAnswer ??
    question.correct_answer;
  if (typeof raw !== "number" && typeof raw !== "string") return false;
  const value = String(raw).trim();
  const key = /^[a-z]$/i.test(value)
    ? value.toUpperCase().charCodeAt(0) - 65
    : /^\d+$/.test(value)
      ? Number(value)
      : -1;
  return Number.isInteger(key) && key >= 0 && key < optionCount;
};
const responseData = (response) => response?.data?.data;
const arrayData = (response) => {
  const value = responseData(response) ?? response?.data;
  return Array.isArray(value) ? value : [];
};
const nameOf = (item) => item?.title ?? item?.name ?? item?.label ?? "";
const active = (item) =>
  item.isActive !== false &&
  item.is_active !== false &&
  (item.status ?? "").toLowerCase() !== "archived";
const questionText = (question) =>
  String(
    question.questionText ?? question.question_text ?? question.text ?? "",
  ).trim();
const errorText = (error) =>
  error?.response?.data?.errors?.[0] ??
  error?.response?.data?.message ??
  error.message ??
  "Something went wrong. Try again.";
const statusOf = (test) => String(test?.status ?? "").toLowerCase();
const itemLabel =
  "grid min-w-0 gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200";
const field =
  "min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";
const box =
  "min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5";
const primary =
  "min-h-11 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-600 disabled:opacity-50";
const secondary =
  "min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const initialSection = (subject = "", topic = "") => ({
  key: crypto.randomUUID(),
  name: "",
  subjectId: intId(subject) ? subject : "",
  topicId: intId(subject) && intId(topic) ? topic : "",
  sourceTestId: "",
  count: "",
  marks: "",
  negative: "",
  difficulty: "",
});

export function chooseGuidedQuestions(candidates, count, seen) {
  const items = [];
  for (const q of candidates) {
    if (items.length >= count) break;
    const key = id(q);
    const stem = questionText(q).replace(/\s+/g, " ").toLowerCase();
    // Avoid borrowing a standalone comprehension item whose passage and
    // siblings must travel together. Live grading needs independent MCQs.
    const type = String(
      q.questionType ?? q.question_type ?? q.type ?? "",
    ).toLowerCase();
    const family = q.familyId ?? q.family_id ?? q.questionFamilyId;
    const options = q.options?.length
      ? q.options
      : (q.optionsHi ?? q.options_hi);
    const status = String(q.status ?? "").toLowerCase();
    const moderation = q.moderationStatus ?? q.moderation_status;
    if (
      !intId(key) ||
      !stem ||
      type !== "mcq" ||
      q.passageId ||
      q.passage_id ||
      !Array.isArray(options) ||
      options.length < 2 ||
      !hasScorableKey(q, options.length) ||
      (status && status !== "active" && status !== "published") ||
      (moderation && moderation !== "approved") ||
      seen.ids.has(key) ||
      seen.stems.has(stem) ||
      (family && seen.families.has(family))
    )
      continue;
    seen.ids.add(key);
    seen.stems.add(stem);
    if (family) seen.families.add(family);
    items.push(q);
  }
  return items;
}

export default function GuidedTestBuilder({
  canCreate = true,
  canSchedule = true,
}) {
  const [searchParams] = useSearchParams();
  const [format, setFormat] = useState(() =>
    intId(searchParams.get("topicId")) ? "topic" : "full",
  );
  const [title, setTitle] = useState("");
  const [duration, setDuration] = useState("");
  const [seriesId, setSeriesId] = useState("");
  const [stageId, setStageId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [sections, setSections] = useState(() => [
    initialSection(searchParams.get("subjectId"), searchParams.get("topicId")),
  ]);
  const [built, setBuilt] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState(false);
  const [start, setStart] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [session, setSession] = useState(null);
  const [lockedSchedule, setLockedSchedule] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [advice, setAdvice] = useState("");
  const writeInFlight = useRef(false);
  const getBuilderTest = async (identifier) =>
    responseData(
      await apiClient.get(`/test-builder/${encodeURIComponent(identifier)}`),
    );

  const setup = useQuery({
    queryKey: ["guided-test-builder", "setup"],
    staleTime: 60_000,
    queryFn: async () => {
      const [series, stages, categories, subjects] = await Promise.all([
        adminAPI.getTestSeries({ includeInactive: false }),
        adminAPI.getStages({ includeInactive: false }),
        adminAPI.getTestCategories({ includeInactive: false }),
        apiClient.get("/admin/subjects", { params: { limit: 200 } }),
      ]);
      return {
        series: arrayData(series).filter(active),
        stages: arrayData(stages).filter(active),
        categories: flattenCategories(arrayData(categories), []).filter(active),
        subjects: arrayData(subjects).filter(active),
      };
    },
  });
  const data = setup.data;
  const series = data?.series.find((item) => id(item) === seriesId);
  const stages = series ? getStagesForSeries(series, data.stages) : [];
  const eligible =
    data?.categories.filter(
      (item) =>
        resolveTestCategoryTabId({ categoryId: id(item) }, data.categories) !==
          "pyp" &&
        isTestCategoryEligible(
          item,
          seriesId,
          stageId ? [Number(stageId)] : [],
          data.categories,
        ),
    ) ?? [];

  const run = async (operation, work) => {
    if (writeInFlight.current) return;
    writeInFlight.current = true;
    setBusy(operation);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      writeInFlight.current = false;
      setBusy("");
    }
  };
  const editSection = (key, fieldName, value) => {
    setSections((rows) =>
      rows.map((row) =>
        row.key === key ? { ...row, [fieldName]: value } : row,
      ),
    );
  };
  const validateSection = (row) =>
    row.name.trim().length > 0 &&
    intId(row.subjectId) &&
    (!row.topicId || intId(row.topicId)) &&
    (!row.sourceTestId || intId(row.sourceTestId)) &&
    intId(row.count) &&
    Number(row.count) <= 100 &&
    row.marks !== "" &&
    Number.isInteger(Number(row.marks)) &&
    Number(row.marks) > 0 &&
    Number(row.marks) <= 100 &&
    row.negative !== "" &&
    Number(row.negative) >= 0 &&
    Number(row.negative) <= Number(row.marks);

  const build = (event) => {
    event.preventDefault();
    return run("preview", async () => {
      if (
        !series ||
        !stages.some((item) => id(item) === stageId) ||
        !eligible.some((item) => id(item) === categoryId)
      )
        throw new Error("Choose a compatible series, stage and category.");
      if (
        !sections.every(validateSection) ||
        new Set(sections.map((row) => row.name.trim().toLowerCase())).size !==
          sections.length
      )
        throw new Error(
          "Each section needs a unique name, subject, question count and valid marking rules.",
        );
      if (sections.reduce((sum, row) => sum + Number(row.count), 0) > 200)
        throw new Error("Choose at most 200 questions across all sections.");
      const results = [];
      const seen = { ids: new Set(), stems: new Set(), families: new Set() };
      for (const row of sections) {
        const criteria = {
          subjectId: row.subjectId,
          ...(row.topicId ? { topicId: row.topicId } : {}),
          ...(row.sourceTestId ? { testId: row.sourceTestId } : {}),
          ...(row.difficulty ? { difficulty: row.difficulty } : {}),
          includeInactive: false,
          status: "active",
          includeFamily: "true",
          limit: 100,
        };
        const questions = [];
        for (
          let page = 1;
          page <= 3 && questions.length < Number(row.count);
          page++
        ) {
          const candidates = arrayData(
            await adminAPI.getQuestions({ ...criteria, page }),
          );
          questions.push(
            ...chooseGuidedQuestions(
              candidates,
              Number(row.count) - questions.length,
              seen,
            ),
          );
          if (candidates.length < criteria.limit) break;
        }
        results.push({ ...row, name: row.name.trim(), questions });
      }
      setBuilt({ slug: `builder-${crypto.randomUUID()}`, sections: results });
      setAdvice("");
    });
  };

  const saveDraft = () =>
    run("save", async () => {
      if (!canCreate) return;
      if (
        !built ||
        !built.sections.every(
          (row) => row.questions.length === Number(row.count),
        )
      )
        return;
      let current = draft;
      if (!current) {
        // Use a stable slug for lost/late responses: don't create a second draft
        // if the first POST committed before its connection was interrupted.
        try {
          current = await getBuilderTest(built.slug);
        } catch (err) {
          if (err.response?.status !== 404) throw err;
        }
        if (!current) {
          const formatName = formatChoices.find(([key]) => key === format)?.[1];
          current = responseData(
            await adminAPI.createTest({
              title: title.trim(),
              slug: built.slug,
              status: "draft",
              description: `${formatName} assembled from Question Bank. Review before publication; not an official previous-year paper.`,
              testSeriesId: seriesId,
              stageId,
              stageIds: [Number(stageId)],
              testCategoryId: categoryId,
              ...(intId(series.examId ?? series.exam_id)
                ? { examId: String(series.examId ?? series.exam_id) }
                : {}),
              duration: Number(duration),
              type: "mock-tests",
              isLive: false,
              negativeMarking: Number(built.sections[0].negative),
              timingPolicy: {
                mode: "overall",
                navigationMode: "free",
                autoSubmit: true,
              },
            }),
          );
        }
        if (!intId(id(current)))
          throw new Error(
            "Could not confirm the draft ID. Retry the same draft.",
          );
        setDraft(current);
      }
      const testId = id(current);
      const detail = await getBuilderTest(testId);
      if (statusOf(detail) !== "draft")
        throw new Error(
          "This test has changed status. Open it in Tests Manager before editing.",
        );
      const existingSections = Array.isArray(detail.sections)
        ? detail.sections
        : [];
      for (const [index, row] of built.sections.entries()) {
        const existing = existingSections.find(
          (item) => item.name === row.name,
        );
        const savedSection =
          existing ??
          responseData(
            await apiClient.post(`/test-builder/${testId}/sections`, {
              name: row.name,
              displayOrder: index + 1,
              componentLevel: format === "module" ? "module" : "section",
              subjectId: Number(row.subjectId),
              expectedQuestions: Number(row.count),
              totalQuestions: Number(row.count),
              marksPerQuestion: Number(row.marks),
              negativeMarks: Number(row.negative),
              totalMarks: Number(row.marks) * Number(row.count),
              duration: Number(duration),
            }),
          );
        if (!intId(id(savedSection)))
          throw new Error(
            `Could not confirm the section for ${row.name}. Retry the same draft.`,
          );
        const attached = await adminAPI.attachTestQuestions(testId, {
          questionIds: row.questions.map((q) => Number(id(q))),
          sectionId: Number(id(savedSection)),
          marks: Number(row.marks),
          negativeMarks: Number(row.negative),
        });
        const placements = arrayData(attached);
        if (placements.length !== row.questions.length)
          throw new Error(
            `Some questions in ${row.name} could not be linked. Check the draft in Tests Manager.`,
          );
      }
      const verified = await getBuilderTest(testId);
      const totalQuestions = built.sections.reduce(
        (sum, row) => sum + row.questions.length,
        0,
      );
      if (Number(verified.questionCount) !== totalQuestions)
        throw new Error(
          "Saved draft does not contain the expected number of questions. Review it in Tests Manager.",
        );
      setDraft(verified);
      setSaved(true);
    });

  const schedule = () =>
    run("schedule", async () => {
      if (!canSchedule || !saved || !confirmed) return;
      const date = new Date(lockedSchedule || start);
      if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now())
        throw new Error("Select a future start time.");
      const iso = date.toISOString();
      const testId = id(draft);
      let current = await getBuilderTest(testId);
      if (statusOf(current) === "draft") {
        current = responseData(
          await adminAPI.updateTestLifecycle(testId, {
            status: "in_review",
            expectedVersion: current.version,
          }),
        );
      }
      if (statusOf(current) === "in_review") {
        current = responseData(
          await adminAPI.updateTestLifecycle(testId, {
            status: "scheduled",
            scheduledAt: iso,
            isLive: true,
            expectedVersion: current.version,
          }),
        );
      }
      if (
        statusOf(current) !== "scheduled" ||
        new Date(current.scheduledAt ?? current.scheduled_at).getTime() !==
          date.getTime()
      )
        throw new Error(
          "The test status or schedule changed. Review it in Tests Manager.",
        );
      setLockedSchedule(iso);
      const live = arrayData(
        await adminAPI.getLiveTests({ testId, limit: 10 }),
      ).find(
        (row) =>
          row.isSyncedLiveTest &&
          row.isActive &&
          String(row.testId) === testId &&
          new Date(row.startTime).getTime() === date.getTime(),
      );
      if (!live)
        throw new Error(
          "The test is scheduled, but its Live Arena session could not be verified. Check Live Tests before announcing it.",
        );
      setSession(live);
    });

  const requestAdvice = () =>
    run("advice", async () => {
      if (!canCreate) return;
      const response = await apiClient.post("/test-builder/blueprint-advice", {
        format,
        sections: built.sections.map((row) => ({
          requested: Number(row.count),
          selected: row.questions.length,
        })),
      });
      const suggestion = responseData(response)?.advice;
      if (!suggestion)
        throw new Error(
          "AI advice is unavailable. You can still review and save your blueprint.",
        );
      setAdvice(suggestion);
    });

  const fullCount = built?.sections.every(
    (row) => row.questions.length === Number(row.count),
  );
  const inProgress = Boolean(busy);
  const testId = id(draft);
  const durationText = Number(duration) > 0 ? `${duration} min` : "";
  return (
    <main className="mx-auto max-w-6xl space-y-5 text-slate-800 dark:text-slate-100">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
          Content Builder · Assessments
        </p>
        <h1 className="text-2xl font-bold sm:text-3xl">AI Test Builder</h1>
        <p className="max-w-2xl text-sm text-slate-600 dark:text-slate-300">
          Build a draft from your Question Bank, review the exact questions, and
          optionally schedule it as a live test.
        </p>
      </header>
      {error && (
        <p
          role="alert"
          className="break-words rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200"
        >
          {error}
        </p>
      )}
      {setup.isPending && <p role="status">Loading assessment options…</p>}
      {setup.isError && (
        <button
          type="button"
          className={secondary}
          onClick={() => setup.refetch()}
        >
          Retry loading assessment options
        </button>
      )}
      {!data ? null : (
        <form onSubmit={build} className={box}>
          <fieldset
            disabled={inProgress || Boolean(built)}
            className="min-w-0 space-y-4"
          >
            <legend className="flex items-center gap-2 text-lg font-bold">
              <ClipboardList className="h-5 w-5" aria-hidden /> 1. Define the
              test
            </legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className={itemLabel}>
                Format
                <select
                  className={field}
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                >
                  {formatChoices.map(([key, label]) => (
                    <option value={key} key={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={itemLabel}>
                Test title
                <input
                  className={field}
                  required
                  minLength={3}
                  maxLength={180}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className={itemLabel}>
                Overall time (minutes)
                <input
                  className={field}
                  required
                  type="number"
                  min="1"
                  max="360"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                />
              </label>
              <label className={itemLabel}>
                Test series
                <select
                  className={field}
                  required
                  value={seriesId}
                  onChange={(e) => {
                    setSeriesId(e.target.value);
                    setStageId("");
                    setCategoryId("");
                  }}
                >
                  <option value="">Select series</option>
                  {data.series.map((item) => (
                    <option value={id(item)} key={id(item)}>
                      {nameOf(item)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={itemLabel}>
                Stage
                <select
                  className={field}
                  disabled={!series}
                  required
                  value={stageId}
                  onChange={(e) => {
                    setStageId(e.target.value);
                    setCategoryId("");
                  }}
                >
                  <option value="">Select stage</option>
                  {stages.map((item) => (
                    <option value={id(item)} key={id(item)}>
                      {nameOf(item)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={itemLabel}>
                Catalog category
                <select
                  className={field}
                  required
                  value={categoryId}
                  disabled={!stageId}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  <option value="">Select category</option>
                  {eligible.map((item) => (
                    <option value={id(item)} key={id(item)}>
                      {getCategoryPathLabel(id(item), data.categories)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              This builder uses an overall timer and independent multiple-choice
              questions. Use Tests Manager for locked section timers, qualifying
              rules, passages, or other question types.
            </p>
            {sections.map((row, index) => (
              <fieldset
                key={row.key}
                className="min-w-0 rounded-lg border border-slate-200 p-3 dark:border-slate-700"
              >
                <legend className="px-1 text-sm font-semibold">
                  Section {index + 1}
                </legend>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <label className={`${itemLabel} col-span-2`}>
                    Section name
                    <input
                      className={field}
                      required
                      maxLength={100}
                      value={row.name}
                      onChange={(e) =>
                        editSection(row.key, "name", e.target.value)
                      }
                    />
                  </label>
                  <label className={`${itemLabel} col-span-2`}>
                    Subject
                    <select
                      className={field}
                      required
                      value={row.subjectId}
                      onChange={(e) =>
                        editSection(row.key, "subjectId", e.target.value)
                      }
                    >
                      <option value="">Select subject</option>
                      {data.subjects.map((item) => (
                        <option value={id(item)} key={id(item)}>
                          {nameOf(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {[
                    ["count", "Questions", 1, 100, 1, true],
                    ["marks", "Marks / correct", 1, 100, 1, true],
                    ["negative", "Deduction / wrong", 0, 100, 0.01, true],
                    ["topicId", "Topic ID (optional)", 1, 2147483647, 1, false],
                    [
                      "sourceTestId",
                      "Source paper ID (optional)",
                      1,
                      2147483647,
                      1,
                      false,
                    ],
                  ].map(([key, label, min, max, step, required]) => (
                    <label className={itemLabel} key={key}>
                      {label}
                      <input
                        className={field}
                        required={required}
                        type="number"
                        min={min}
                        max={max}
                        step={step}
                        value={row[key]}
                        onChange={(e) =>
                          editSection(row.key, key, e.target.value)
                        }
                      />
                    </label>
                  ))}
                  <label className={itemLabel}>
                    Difficulty
                    <select
                      className={field}
                      value={row.difficulty}
                      onChange={(e) =>
                        editSection(row.key, "difficulty", e.target.value)
                      }
                    >
                      <option value="">Any</option>
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                  </label>
                </div>
                {sections.length > 1 && (
                  <button
                    className={`${secondary} mt-3`}
                    type="button"
                    onClick={() =>
                      setSections((rows) =>
                        rows.filter((item) => item.key !== row.key),
                      )
                    }
                  >
                    Remove section {index + 1}
                  </button>
                )}
              </fieldset>
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={secondary}
                disabled={sections.length >= 8}
                onClick={() =>
                  setSections((rows) => [...rows, initialSection()])
                }
              >
                Add section
              </button>
              <button type="submit" className={primary}>
                {busy === "preview"
                  ? "Finding questions…"
                  : "Build question preview"}
              </button>
            </div>
          </fieldset>
          {built && !draft && (
            <button
              type="button"
              disabled={inProgress}
              className={secondary}
              onClick={() => {
                setBuilt(null);
                setAdvice("");
                setError("");
              }}
            >
              Change blueprint
            </button>
          )}
        </form>
      )}
      {built && (
        <section className={box}>
          <h2 className="text-lg font-bold">2. Review questions</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {durationText}. No questions are written by AI or marked as official
            PYQs. Edit, verify answers and preview in Tests Manager before
            scheduling.
          </p>
          {!fullCount && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              The scanned bank pages don’t have enough unique eligible questions
              for this blueprint. Change the filters or lower the target.
            </p>
          )}
          {built.sections.map((row) => (
            <details
              className="min-w-0 rounded-lg border border-slate-200 p-3 dark:border-slate-700"
              key={row.key}
            >
              <summary className="cursor-pointer break-words font-semibold">
                {row.name}: {row.questions.length}/{row.count} questions · +
                {row.marks} / −{row.negative}
              </summary>
              {row.questions.length > 0 && (
                <ol className="mt-2 list-decimal space-y-2 break-words pl-6 text-sm">
                  {row.questions.map((question) => (
                    <li className="break-words" key={id(question)}>
                      {questionText(question)}{" "}
                      <span className="text-xs text-slate-500">
                        #{id(question)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </details>
          ))}
          {!canCreate && (
            <p className="text-sm">
              You can preview this blueprint, but saving a draft or requesting
              AI advice requires test creation permission.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`${secondary} inline-flex items-center gap-2`}
              disabled={!canCreate || inProgress}
              onClick={requestAdvice}
            >
              <Sparkles className="h-4 w-4" aria-hidden />{" "}
              {busy === "advice"
                ? "Requesting advice…"
                : "Ask AI to review coverage"}
            </button>
            <button
              type="button"
              className={primary}
              disabled={!canCreate || inProgress || !fullCount || saved}
              onClick={saveDraft}
            >
              {busy === "save"
                ? "Saving draft…"
                : saved
                  ? "Draft saved"
                  : draft
                    ? "Retry saving this draft"
                    : "Save draft"}
            </button>
          </div>
          {advice && (
            <p
              role="status"
              className="whitespace-pre-wrap break-words rounded-lg bg-indigo-50 p-3 text-sm dark:bg-indigo-950/40"
            >
              <strong>AI review (advisory only)</strong>
              <br />
              {advice}
            </p>
          )}
          {draft && (
            <Link
              className="inline-block break-words text-sm font-semibold text-indigo-700 dark:text-indigo-300"
              to={`/admin/tests?testId=${testId}&edit=true`}
            >
              Open test #{testId} in Tests Manager
            </Link>
          )}
        </section>
      )}
      {saved && !canSchedule && (
        <p className={box}>
          The draft is saved. A test editor can schedule it.
        </p>
      )}
      {saved && canSchedule && (
        <section className={box}>
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <CalendarClock className="h-5 w-5" aria-hidden /> 3. Schedule live
            (optional)
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Use your device’s local time. The live window lasts {durationText};
            final content review is required first.
          </p>
          <label className={`${itemLabel} max-w-xs`}>
            Live start
            <input
              className={field}
              type="datetime-local"
              value={start}
              disabled={inProgress || Boolean(lockedSchedule)}
              onChange={(e) => {
                setStart(e.target.value);
                setConfirmed(false);
              }}
            />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              className="mt-1"
              type="checkbox"
              checked={confirmed}
              disabled={inProgress || Boolean(session)}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I reviewed the questions, answer keys, marks and timing. Schedule
            this test for learners.
          </label>
          <button
            type="button"
            className={primary}
            disabled={!start || !confirmed || inProgress || Boolean(session)}
            onClick={schedule}
          >
            {busy === "schedule"
              ? "Checking schedule…"
              : session
                ? "Live session verified"
                : lockedSchedule
                  ? "Verify live session"
                  : "Confirm live schedule"}
          </button>
          {session && (
            <p role="status" className="text-sm font-semibold">
              Live test #{session.liveTestId ?? session.id} scheduled for{" "}
              {new Date(session.startTime).toLocaleString()}.
            </p>
          )}
        </section>
      )}
    </main>
  );
}
