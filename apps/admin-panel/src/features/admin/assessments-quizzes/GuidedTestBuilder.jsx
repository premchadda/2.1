import { useEffect, useRef, useState } from "react";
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

const STORAGE_KEY = "trstprep.guidedTestBuilder.v1";
const formatChoices = [
  ["full", "Full mock"],
  ["mini", "Mini mock"],
  ["sectional", "Sectional"],
  ["module", "Module"],
  ["topic", "Topic test"],
  ["custom", "Custom"],
];
const intId = (value) => {
  const trimmed = String(value ?? "").trim();
  return (
    trimmed.length > 0 &&
    /^\d+$/.test(trimmed) &&
    Number.isInteger(Number(trimmed)) &&
    Number(trimmed) > 0 &&
    Number(trimmed) <= 2147483647
  );
};
const roundMoney = (value) => Math.round(Number(value) * 100) / 100;
const readStoredState = () => {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
};
const clearStoredState = () => {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage access errors (private browsing / disabled storage).
  }
};
export function computeSectionDurations(totalDuration, sectionCount) {
  const count = Number(sectionCount);
  const total = Number(totalDuration);
  if (!Number.isInteger(count) || count <= 0) return [];
  if (!Number.isFinite(total) || total <= 0) return Array(count).fill(0);
  const wholeTotal = Math.floor(total);
  if (wholeTotal < count) {
    return Array.from({ length: count }, (_, idx) =>
      idx < wholeTotal ? 1 : 0,
    );
  }
  const base = Math.floor(wholeTotal / count);
  const remainder = wholeTotal % count;
  return Array.from(
    { length: count },
    (_, idx) => base + (idx < remainder ? 1 : 0),
  );
}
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
const initialSection = (subject = "", topic = "") => {
  const cleanSubject = String(subject ?? "").trim();
  const cleanTopic = String(topic ?? "").trim();
  return {
    key: crypto.randomUUID(),
    name: "",
    subjectId: intId(cleanSubject) ? cleanSubject : "",
    topicId: intId(cleanSubject) && intId(cleanTopic) ? cleanTopic : "",
    sourceTestId: "",
    count: "",
    marks: "",
    negative: "",
    difficulty: "",
  };
};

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
  const paramSubjectId = String(searchParams.get("subjectId") ?? "").trim();
  const paramTopicId = String(searchParams.get("topicId") ?? "").trim();
  const [stored] = useState(() => {
    const savedState = readStoredState();
    if (!savedState) return null;
    if (
      (paramSubjectId || paramTopicId) &&
      !savedState.built &&
      !savedState.draft
    ) {
      return null;
    }
    return savedState;
  });
  const [format, setFormat] = useState(() =>
    typeof stored?.format === "string"
      ? stored.format
      : intId(paramTopicId)
        ? "topic"
        : "full",
  );
  const [title, setTitle] = useState(() =>
    typeof stored?.title === "string" ? stored.title : "",
  );
  const [duration, setDuration] = useState(() =>
    typeof stored?.duration === "string" ? stored.duration : "",
  );
  const [seriesId, setSeriesId] = useState(() =>
    typeof stored?.seriesId === "string" ? stored.seriesId : "",
  );
  const [stageId, setStageId] = useState(() =>
    typeof stored?.stageId === "string" ? stored.stageId : "",
  );
  const [categoryId, setCategoryId] = useState(() =>
    typeof stored?.categoryId === "string" ? stored.categoryId : "",
  );
  const [sections, setSections] = useState(() =>
    Array.isArray(stored?.sections) && stored.sections.length > 0
      ? stored.sections
      : [initialSection(paramSubjectId, paramTopicId)],
  );
  const [built, setBuilt] = useState(() => stored?.built ?? null);
  const [draft, setDraft] = useState(() => stored?.draft ?? null);
  const [saved, setSaved] = useState(() => Boolean(stored?.saved));
  const [start, setStart] = useState(() =>
    typeof stored?.start === "string" ? stored.start : "",
  );
  const [confirmed, setConfirmed] = useState(false);
  const [session, setSession] = useState(null);
  const [lockedSchedule, setLockedSchedule] = useState(() =>
    typeof stored?.lockedSchedule === "string" ? stored.lockedSchedule : "",
  );
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [advice, setAdvice] = useState("");
  const writeInFlight = useRef(false);
  const hasPersistedContent = Boolean(
    title ||
    duration ||
    seriesId ||
    stageId ||
    categoryId ||
    built ||
    draft ||
    saved ||
    start ||
    lockedSchedule ||
    sections.length > 1 ||
    sections.some(
      (row) =>
        row.name ||
        row.subjectId ||
        row.topicId ||
        row.sourceTestId ||
        row.count ||
        row.marks ||
        row.negative ||
        row.difficulty,
    ),
  );
  useEffect(() => {
    try {
      if (!hasPersistedContent) {
        clearStoredState();
        return;
      }
      window.sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          format,
          title,
          duration,
          seriesId,
          stageId,
          categoryId,
          sections,
          built,
          draft,
          saved,
          start,
          lockedSchedule,
        }),
      );
    } catch {
      // Ignore storage quota/availability errors.
    }
  }, [
    hasPersistedContent,
    format,
    title,
    duration,
    seriesId,
    stageId,
    categoryId,
    sections,
    built,
    draft,
    saved,
    start,
    lockedSchedule,
  ]);
  const resetBuilder = () => {
    clearStoredState();
    setFormat(intId(paramTopicId) ? "topic" : "full");
    setTitle("");
    setDuration("");
    setSeriesId("");
    setStageId("");
    setCategoryId("");
    setSections([initialSection(paramSubjectId, paramTopicId)]);
    setBuilt(null);
    setDraft(null);
    setSaved(false);
    setStart("");
    setConfirmed(false);
    setSession(null);
    setLockedSchedule("");
    setError("");
    setAdvice("");
  };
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
        apiClient.get("/admin/subjects", { params: { limit: 500 } }),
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
  const validateSection = (row) => {
    const topicId = String(row.topicId ?? "").trim();
    const sourceTestId = String(row.sourceTestId ?? "").trim();
    const marks = Number(row.marks);
    const negative = Number(row.negative);
    return (
      row.name.trim().length > 0 &&
      intId(row.subjectId) &&
      (!topicId || intId(topicId)) &&
      (!sourceTestId || intId(sourceTestId)) &&
      intId(row.count) &&
      Number(row.count) <= 100 &&
      row.marks !== "" &&
      Number.isFinite(marks) &&
      marks > 0 &&
      marks <= 100 &&
      row.negative !== "" &&
      Number.isFinite(negative) &&
      negative >= 0 &&
      negative <= marks
    );
  };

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
      // Identical filters in separate sections share the same bank page
      // within this preview; selection still de-duplicates globally.
      const bankPages = new Map();
      for (const row of sections) {
        const topicId = String(row.topicId ?? "").trim();
        const sourceTestId = String(row.sourceTestId ?? "").trim();
        const criteria = {
          subjectId: row.subjectId,
          ...(topicId ? { topicId } : {}),
          ...(sourceTestId ? { testId: sourceTestId } : {}),
          ...(row.difficulty ? { difficulty: row.difficulty } : {}),
          type: "mcq",
          includeInactive: false,
          status: "active",
          includeFamily: "true",
          limit: 100,
        };
        const questions = [];
        let scanned = 0;
        for (
          let page = 1;
          page <= 10 && questions.length < Number(row.count);
          page++
        ) {
          const params = { ...criteria, page };
          const key = JSON.stringify(params);
          if (!bankPages.has(key)) {
            const response = await adminAPI.getQuestions(params);
            bankPages.set(key, arrayData(response));
          }
          const candidates = bankPages.get(key);
          scanned += candidates.length;
          questions.push(
            ...chooseGuidedQuestions(
              candidates,
              Number(row.count) - questions.length,
              seen,
            ),
          );
          if (candidates.length < criteria.limit) break;
        }
        results.push({
          ...row,
          name: row.name.trim(),
          topicId,
          sourceTestId,
          questions,
          scanned,
        });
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
      const totalQuestions = built.sections.reduce(
        (sum, row) => sum + Number(row.count),
        0,
      );
      const totalMarks = roundMoney(
        built.sections.reduce(
          (sum, row) => sum + Number(row.marks) * Number(row.count),
          0,
        ),
      );
      const negativeValues = new Set(
        built.sections.map((row) => Number(row.negative)),
      );
      const testNegativeMarking =
        negativeValues.size === 1 ? Number(built.sections[0].negative) : 0;
      const sectionDurations = computeSectionDurations(
        Number(duration),
        built.sections.length,
      );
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
              totalQuestions,
              totalMarks,
              type: "mock-tests",
              isLive: false,
              negativeMarking: testNegativeMarking,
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
      const sectionKey = (name) =>
        String(name ?? "")
          .trim()
          .toLowerCase();
      const expectedByName = new Map(
        built.sections.map((row) => [sectionKey(row.name), row]),
      );
      const existingByName = new Map();
      const existingById = new Map();
      for (const section of existingSections) {
        const name = sectionKey(section.name);
        if (
          !expectedByName.has(name) ||
          existingByName.has(name) ||
          !intId(id(section))
        ) {
          throw new Error(
            "The draft contains different sections. Review it in Tests Manager.",
          );
        }
        existingByName.set(name, section);
        existingById.set(id(section), expectedByName.get(name));
      }
      const placedBySection = new Map();
      const existingCount = Number(detail.questionCount ?? 0);
      if (
        !Number.isInteger(existingCount) ||
        existingCount < 0 ||
        existingCount > totalQuestions
      ) {
        throw new Error(
          "The draft contains different question placements. Review it in Tests Manager.",
        );
      }
      if (existingCount > 0) {
        // This route returns all actual placements, unlike /admin/questions
        // whose standard page is capped at 100 even if a larger limit is sent.
        const placements = responseData(
          await apiClient.get(
            `/test-builder/${encodeURIComponent(testId)}/questions`,
          ),
        );
        if (!Array.isArray(placements) || placements.length !== existingCount) {
          throw new Error(
            "Could not confirm every existing question placement. Review it in Tests Manager.",
          );
        }
        // Stored canonical placements are ordered by test question order.
        // An interrupted serial save can only leave a prefix; appending to a
        // differently ordered or edited draft would silently change its paper.
        const expectedOrder = built.sections.flatMap((row) =>
          row.questions.map((question) => ({
            row,
            questionId: Number(id(question)),
          })),
        );
        for (const [index, question] of placements.entries()) {
          const sectionId = String(
            question.section_id ?? question.sectionId ?? "",
          );
          const row = existingById.get(sectionId);
          const questionId = Number(id(question));
          const expected = expectedOrder[index];
          const placed = placedBySection.get(sectionId) || new Set();
          if (
            !row ||
            row !== expected?.row ||
            questionId !== expected?.questionId ||
            placed.has(questionId) ||
            (question.marks != null &&
              Number(question.marks) !== Number(row.marks)) ||
            ((question.negative_marks ?? question.negativeMarks) != null &&
              Number(question.negative_marks ?? question.negativeMarks) !==
                Number(row.negative))
          ) {
            throw new Error(
              "The draft contains different question placements or marks. Review it in Tests Manager.",
            );
          }
          placed.add(questionId);
          placedBySection.set(sectionId, placed);
        }
      }
      for (const [index, row] of built.sections.entries()) {
        const existing = existingByName.get(sectionKey(row.name));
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
              totalMarks: roundMoney(Number(row.marks) * Number(row.count)),
              duration: sectionDurations[index],
            }),
          );
        if (!intId(id(savedSection)))
          throw new Error(
            `Could not confirm the section for ${row.name}. Retry the same draft.`,
          );
        const sectionId = Number(id(savedSection));
        const alreadyPlaced =
          placedBySection.get(String(sectionId)) ?? new Set();
        const questionIds = row.questions
          .map((q) => Number(id(q)))
          .filter((questionId) => !alreadyPlaced.has(questionId));
        if (questionIds.length) {
          const attached = await adminAPI.attachTestQuestions(testId, {
            questionIds,
            sectionId,
            marks: Number(row.marks),
            negativeMarks: Number(row.negative),
          });
          const placements = arrayData(attached);
          const confirmedIds = new Set(
            placements.map((placement) =>
              Number(placement.question_id ?? placement.questionId),
            ),
          );
          if (
            placements.length !== questionIds.length ||
            !questionIds.every((questionId) => confirmedIds.has(questionId))
          ) {
            throw new Error(
              `Some questions in ${row.name} could not be linked. Check the draft in Tests Manager.`,
            );
          }
        }
      }
      const verified = await getBuilderTest(testId);
      const expectedTotal = built.sections.reduce(
        (sum, row) => sum + row.questions.length,
        0,
      );
      if (Number(verified.questionCount) !== expectedTotal)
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
      const existingScheduledTime = new Date(
        current.scheduledAt ?? current.scheduled_at,
      ).getTime();
      if (
        statusOf(current) === "scheduled" &&
        !lockedSchedule &&
        existingScheduledTime !== date.getTime()
      ) {
        current = responseData(
          await adminAPI.updateTestLifecycle(testId, {
            status: "in_review",
            expectedVersion: current.version,
          }),
        );
      }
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
          "The test is scheduled, but its Live Arena session could not be verified. Check Live Tests or unlock the time to reschedule.",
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
  const totalScanned =
    built?.sections.reduce((sum, row) => sum + (Number(row.scanned) || 0), 0) ??
    0;
  const hasMixedNegativeMarking =
    Boolean(built) &&
    new Set(built.sections.map((row) => Number(row.negative))).size > 1;
  const sectionDurations = computeSectionDurations(
    Number(duration),
    sections.length,
  );
  const inProgress = Boolean(busy);
  const testId = id(draft);
  const durationText = Number(duration) > 0 ? `${duration} min` : "";
  return (
    <main className="mx-auto max-w-6xl space-y-5 text-slate-800 dark:text-slate-100">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Content Builder · Assessments
          </p>
          <h1 className="text-2xl font-bold sm:text-3xl">AI Test Builder</h1>
          <p className="max-w-2xl text-sm text-slate-600 dark:text-slate-300">
            Build a draft from your Question Bank, review the exact questions,
            and optionally schedule it as a live test.
          </p>
        </div>
        {hasPersistedContent && (
          <button
            type="button"
            className={secondary}
            disabled={inProgress}
            onClick={resetBuilder}
          >
            Start over
          </button>
        )}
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
                    ["marks", "Marks / correct", 0.25, 100, 0.25, true],
                    ["negative", "Deduction / wrong", 0, 100, "any", true],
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
                {Number(duration) > 0 && (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Allocated time share: {sectionDurations[index]} min
                  </p>
                )}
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
            {hasMixedNegativeMarking &&
              " Sections use different negative markings; test-level negativeMarking defaults to 0 while each section keeps its own deduction."}
          </p>
          {!fullCount && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Scanned {totalScanned} bank {totalScanned === 1 ? "row" : "rows"}{" "}
              and couldn’t find enough unique eligible questions for this
              blueprint. Change the filters or lower the target.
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
              disabled={
                inProgress || Boolean(session) || Boolean(lockedSchedule)
              }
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
          <div className="flex flex-wrap gap-2">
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
            {lockedSchedule && !session && (
              <button
                type="button"
                className={secondary}
                disabled={inProgress}
                onClick={() => {
                  setLockedSchedule("");
                  setConfirmed(false);
                  setError("");
                }}
              >
                Unlock time to reschedule
              </button>
            )}
          </div>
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
