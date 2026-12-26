import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import SubtopicSelect from "./SubtopicSelect";
import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { toast } from "react-hot-toast";
import {
  X,
  Save,
  FileText,
  CheckCircle,
  Settings,
  Copy,
  AlertTriangle,
} from "lucide-react";
import { DIFFICULTY_LEVELS } from "../../../../shared/config/difficultyConfig.js";
import {
  QUESTION_TYPES,
  STATUS_OPTIONS,
} from "../../../../shared/config/questionConstants.js";
import { QUESTION_CATEGORIES } from "../../../../shared/config/questionCategories.js";
import { OptionEditor } from "./OptionEditor";
import { editOptionOrder, validateQuestion } from "./questionOptionEdits";
import RichQuestionField from "./RichQuestionField";
import { isSafeImageUrl } from "../../../../shared/lib/sanitizeHtml.js";
import {
  getSectionId,
  getSectionName,
  sectionValueMatches,
} from "./questionHelpers.js";

// Authoring format is independent of the response type (mcq/msq/numeric/...):
// a cloze or error-detection question usually still uses a single-answer MCQ.
const QUESTION_FORMATS = [
  { value: "", label: "Standard" },
  { value: "cloze", label: "Cloze test" },
  { value: "comprehension", label: "Reading comprehension" },
  { value: "error_detection", label: "Error detection" },
  { value: "sentence_improvement", label: "Sentence improvement" },
  { value: "voice", label: "Active/passive voice" },
  { value: "narration", label: "Direct/indirect speech" },
  { value: "synonym_antonym", label: "Synonym / antonym" },
  { value: "idiom", label: "Idiom / phrase" },
  { value: "one_word_substitution", label: "One-word substitution" },
  { value: "fill_in_blanks", label: "Fill in the blanks" },
  { value: "spelling", label: "Spelling" },
  { value: "sentence_arrangement", label: "Sentence arrangement (PQRS)" },
  { value: "paragraph_arrangement", label: "Paragraph arrangement" },
  { value: "data_interpretation", label: "Data interpretation" },
  { value: "puzzle_set", label: "Puzzle / seating arrangement" },
  { value: "matching", label: "Matching" },
  { value: "assertion_reason", label: "Assertion–reason" },
];

export default function QuestionForm({
  isOpen,
  onClose,
  onSubmit,
  formData,
  setFormData,
  editingId,
  subjects,
  chapters,
  topics,
  passages,
  sections = [],
  saving,
  saveIssues = [],
  onOpenPassages,
  practice = false,
}) {
  const [activeTab, setActiveTab] = useState("content");
  const [imageError, setImageError] = useState("");
  const submitRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const pending = saving || submitting;
  const close = (event) => {
    if (!pending && !submitRef.current) onClose(event);
  };

  useEffect(() => {
    if (isOpen) {
      setActiveTab("content");
      setImageError("");
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const tabs = [
    { id: "content", label: "Content", icon: FileText },
    { id: "options", label: "Options", icon: CheckCircle },
    { id: "metadata", label: "Metadata", icon: Settings },
  ];

  const handleSubmit = async (event, status) => {
    event.preventDefault();
    if (pending || submitRef.current) return;

    const issue = validateQuestion(formData);
    if (issue) {
      setActiveTab(issue.tab);
      toast.error(issue.message);
      return;
    }
    const question =
      typeof formData.tags === "string"
        ? {
            ...formData,
            tags: formData.tags
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean),
          }
        : formData;
    submitRef.current = true;
    try {
      const result = onSubmit(
        question,
        status ?? (practice ? "active" : undefined),
      );
      if (result?.then) {
        setSubmitting(true);
        await result;
      }
    } finally {
      submitRef.current = false;
      setSubmitting(false);
    }
  };

  const rawSubjectVal = String(
    formData.subjectId ?? formData.subject ?? "",
  ).trim();
  const matchedSubject = subjects.find((s) =>
    [s.id, s._id, s.slug, s.name, s.label]
      .filter((v) => v !== null && v !== undefined && v !== "")
      .some((v) => String(v).toLowerCase() === rawSubjectVal.toLowerCase()),
  );
  const selectedSubjectValue = matchedSubject
    ? String(matchedSubject._id || matchedSubject.id)
    : rawSubjectVal;

  // Saved taxonomy IDs are authoritative. Legacy display labels must not
  // override selected values or be used as the parent key for child options.
  const chapterOptions = chapters.filter(
    (c) => String(c.subjectId ?? c.subject_id ?? "") === selectedSubjectValue,
  );
  const resolveValue = (options, id, label) => {
    const key = String(id ?? label ?? "");
    const match = options.find((row) =>
      (id != null
        ? [row.id, row._id, row.public_id]
        : [row.id, row._id, row.slug, row.title, row.name]
      ).some((ref) => ref != null && String(ref) === key),
    );
    return { value: match ? String(match.id ?? match._id) : key, match };
  };
  const selectedChapter = resolveValue(
    chapterOptions,
    formData.chapterId,
    formData.chapter,
  );
  const topicOptions = topics.filter(
    (t) => String(t.chapterId ?? t.chapter_id ?? "") === selectedChapter.value,
  );
  const selectedTopic = resolveValue(
    topicOptions,
    formData.topicId,
    formData.topic,
  );
  const sectionOptions = sections.filter((entry) => {
    const sectionId = getSectionId(entry);
    if (sectionId == null) return false;
    if (!formData.testId) return true;
    return (
      String(entry.test_id ?? entry.testId ?? "") === String(formData.testId) ||
      (formData.sectionId != null &&
        String(sectionId) === String(formData.sectionId))
    );
  });
  const savedSection =
    formData.sectionId != null ? String(formData.sectionId) : "";
  const legacyMatches =
    !savedSection && formData.section
      ? sectionOptions.filter((entry) =>
          sectionValueMatches(entry, formData.section),
        )
      : [];
  const selectedSectionValue =
    savedSection ||
    (legacyMatches.length === 1
      ? String(getSectionId(legacyMatches[0]))
      : formData.section
        ? "__saved_section_label"
        : "");
  const sectionMissing =
    selectedSectionValue &&
    !sectionOptions.some(
      (entry) => String(getSectionId(entry)) === selectedSectionValue,
    );
  const savedPassage = formData.passageId;
  const passageOptions = passages ?? [];
  const passageMissing =
    savedPassage != null &&
    savedPassage !== "" &&
    !passageOptions.some(
      (entry) => String(entry._id ?? entry.id) === String(savedPassage),
    );

  const modalContent = (
    <DialogSurface
      labelledBy="question-form-title"
      onDismiss={close}
      dismissDisabled={pending}
      aria-busy={pending}
      closeOnBackdrop
      className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[9970] p-2 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-gray-900 rounded-xl w-full max-w-4xl max-h-[min(96vh,96dvh)] h-[96dvh] overflow-hidden flex flex-col outline-none"
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-gray-200 dark:border-gray-700 flex shrink-0 items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2
                id="question-form-title"
                className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100"
              >
                {editingId ? "Edit" : "Create"}{" "}
                {practice ? "Practice Question" : "Question"}
              </h2>
              {editingId && formData.expectedVersion != null && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                  v{formData.expectedVersion}
                </span>
              )}
            </div>
          </div>
          <button
            disabled={pending}
            onClick={(event) => {
              close(event);
            }}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div
          className="border-b border-gray-200 px-4 sm:px-6"
          role="tablist"
          aria-label="Question form sections"
        >
          <div className="flex min-w-0 flex-wrap gap-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls={`panel-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap
                  ${
                    activeTab === tab.id
                      ? "border-indigo-600 text-indigo-600"
                      : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
              >
                <tab.icon className="w-4 h-4" />
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Form Content */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto">
          <fieldset
            disabled={pending}
            className="m-0 min-w-0 border-0 p-4 sm:p-6"
          >
            {/* Content Tab */}
            {activeTab === "content" && (
              <div className="space-y-6">
                {!practice && (
                  <>
                    <RichQuestionField
                      id="question-directions"
                      label="Directions"
                      value={formData.directions ?? ""}
                      onChange={(directions) =>
                        setFormData((previous) => ({ ...previous, directions }))
                      }
                    />
                    <RichQuestionField
                      id="question-directions-hindi"
                      label="Directions (Hindi)"
                      value={formData.directionsHi ?? ""}
                      onChange={(directionsHi) =>
                        setFormData((previous) => ({
                          ...previous,
                          directionsHi,
                        }))
                      }
                    />
                  </>
                )}
                <RichQuestionField
                  id="question-text"
                  label="Question Text"
                  required
                  value={formData.questionText}
                  onChange={(questionText) =>
                    setFormData((previous) => ({ ...previous, questionText }))
                  }
                />
                <RichQuestionField
                  id="question-text-hindi"
                  label="Question Text (Hindi)"
                  value={formData.questionTextHi ?? ""}
                  onChange={(questionTextHi) =>
                    setFormData((previous) => ({ ...previous, questionTextHi }))
                  }
                  action={
                    formData.questionText &&
                    !formData.questionTextHi && (
                      <button
                        type="button"
                        onClick={() =>
                          setFormData((previous) => ({
                            ...previous,
                            questionTextHi: previous.questionText,
                          }))
                        }
                        className="flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800 dark:text-indigo-300"
                      >
                        <Copy className="h-3 w-3" /> Copy English structure
                      </button>
                    )
                  }
                />

                {!practice && (
                  <>
                    <div className="mb-4">
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        Category <span className="text-red-500">*</span>
                      </label>
                      <div className="flex gap-2">
                        {QUESTION_CATEGORIES.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setFormData({ ...formData, category: c.id })
                            }
                            className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border-2 transition-all
                            ${
                              formData.category === c.id
                                ? `bg-white ${c.id === "mock-tests" ? "border-indigo-500 text-indigo-600" : c.id === "pyp" ? "border-amber-500 text-amber-600" : "border-emerald-500 text-emerald-600"}`
                                : "border-gray-200 text-gray-500 hover:border-gray-300 hover:bg-gray-50"
                            }`}
                          >
                            <c.icon className="w-4 h-4" />
                            {c.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="subject"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Subject <span className="text-red-500">*</span>
                    </label>
                    <select
                      id="subject"
                      required
                      value={selectedSubjectValue}
                      onChange={(e) => {
                        const chosenId = e.target.value;
                        const chosenObj = subjects.find(
                          (s) => String(s._id || s.id) === String(chosenId),
                        );
                        setFormData({
                          ...formData,
                          subject:
                            chosenObj?.name || chosenObj?.label || chosenId,
                          subjectId: chosenId
                            ? /^\d+$/.test(chosenId)
                              ? Number(chosenId)
                              : chosenId
                            : null,
                          chapter: "",
                          chapterId: null,
                          topic: "",
                          topicId: null,
                          subtopicId: null,
                        });
                      }}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="">Select Subject</option>
                      {selectedSubjectValue && !matchedSubject && (
                        <option value={selectedSubjectValue}>
                          {formData.subject || selectedSubjectValue}
                        </option>
                      )}
                      {subjects.map((s) => (
                        <option key={s._id || s.id} value={s._id || s.id}>
                          {s.name || s.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="question-type"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Question Type
                    </label>
                    <select
                      id="question-type"
                      value={formData.type}
                      onChange={(e) => {
                        const nt = e.target.value;
                        // Revived dead logic: preserve correct handling for all types
                        if (nt === "numeric" || nt === "descriptive") {
                          setFormData({
                            ...editOptionOrder(formData, []),
                            type: nt,
                            correctOption: nt === "numeric" ? "" : null,
                          });
                        } else if (nt === "true_false" || nt === "true-false") {
                          setFormData({
                            ...editOptionOrder(formData, [-1, -1]),
                            type: nt,
                            options: ["True", "False"],
                            // BUGFIX: force explicit choice instead of
                            // pre-ticking "True" (first option).
                            correctOption: null,
                          });
                        } else if (nt === "msq") {
                          setFormData({
                            ...formData,
                            type: nt,
                            options: formData.options?.length
                              ? formData.options
                              : ["", "", "", ""],
                            correctOption: Array.isArray(formData.correctOption)
                              ? formData.correctOption
                              : [],
                          });
                        } else {
                          setFormData({
                            ...formData,
                            type: nt,
                            options: formData.options?.length
                              ? formData.options
                              : ["", "", "", ""],
                            // BUGFIX: no silent Option-A default on type switch.
                            correctOption: null,
                          });
                        }
                      }}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    >
                      {QUESTION_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {!practice && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label
                          htmlFor="section"
                          className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                        >
                          Section
                        </label>
                        <select
                          id="section"
                          value={selectedSectionValue}
                          onChange={(e) => {
                            const sectionId = e.target.value;
                            const matched = sectionOptions.find(
                              (entry) =>
                                String(getSectionId(entry)) === sectionId,
                            );
                            setFormData({
                              ...formData,
                              section: matched ? getSectionName(matched) : "",
                              sectionId: matched ? getSectionId(matched) : null,
                            });
                          }}
                          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                        >
                          <option value="">Select Section</option>
                          {sectionMissing && (
                            <option value={selectedSectionValue}>
                              Saved:{" "}
                              {formData.section || `Section #${savedSection}`}{" "}
                              (not in this list)
                            </option>
                          )}
                          {sectionOptions.map((s) => (
                            <option
                              key={getSectionId(s)}
                              value={String(getSectionId(s))}
                            >
                              {getSectionName(s)}
                              {s.test_title ? ` - ${s.test_title}` : ""}
                            </option>
                          ))}
                        </select>
                        {formData.testId && sectionOptions.length === 0 && (
                          <p className="text-xs text-gray-500 mt-1">
                            No sections linked to this test.
                          </p>
                        )}
                      </div>
                      <div>
                        <label
                          htmlFor="question-number"
                          className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                        >
                          Question Number
                        </label>
                        <input
                          id="question-number"
                          type="number"
                          min="1"
                          value={formData.questionNumber || ""}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              questionNumber: e.target.value
                                ? parseInt(e.target.value)
                                : null,
                            })
                          }
                          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                          placeholder="Auto-assigned if empty"
                        />
                      </div>
                    </div>
                  </>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="chapter"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Chapter
                    </label>
                    <select
                      id="chapter"
                      value={selectedChapter.value}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData({
                          ...formData,
                          chapter: val,
                          chapterId: val
                            ? /^\d+$/.test(val)
                              ? Number(val)
                              : val
                            : null,
                          topic: "",
                          topicId: null,
                          subtopicId: null,
                        });
                      }}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                      disabled={!selectedSubjectValue}
                    >
                      <option value="">Select Chapter</option>
                      {selectedChapter.value && !selectedChapter.match && (
                        <option value={selectedChapter.value}>
                          Saved: {formData.chapter || selectedChapter.value}{" "}
                          (not in current choices)
                        </option>
                      )}
                      {chapterOptions.map((c) => (
                        <option key={c.id ?? c._id} value={c.id ?? c._id}>
                          {c.title || c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="topic"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Topic
                    </label>
                    <select
                      id="topic"
                      value={selectedTopic.value}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData({
                          ...formData,
                          topic: val,
                          subtopicId: null,
                          topicId: val
                            ? /^\d+$/.test(val)
                              ? Number(val)
                              : val
                            : null,
                        });
                      }}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                      disabled={!selectedChapter.value}
                    >
                      <option value="">Select Topic</option>
                      {selectedTopic.value && !selectedTopic.match && (
                        <option value={selectedTopic.value}>
                          Saved: {formData.topic || selectedTopic.value} (not in
                          current choices)
                        </option>
                      )}
                      {topicOptions.map((t) => (
                        <option key={t.id ?? t._id} value={t.id ?? t._id}>
                          {t.name || t.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <SubtopicSelect
                    topicId={
                      formData.topicId ??
                      (selectedTopic.match ? selectedTopic.value : null)
                    }
                    value={formData.subtopicId}
                    onChange={(subtopicId) =>
                      setFormData({ ...formData, subtopicId })
                    }
                  />
                </div>
              </div>
            )}

            {/* Options Tab */}
            {activeTab === "options" && (
              <div className="space-y-6">
                <OptionEditor
                  options={formData.options}
                  correctOption={formData.correctOption}
                  onChange={(options) => setFormData({ ...formData, options })}
                  onCorrectChange={(correctOption) =>
                    setFormData({ ...formData, correctOption })
                  }
                  onOptionOrderChange={(order) =>
                    setFormData((previous) => editOptionOrder(previous, order))
                  }
                  type={formData.type}
                />

                {!["numeric", "descriptive"].includes(formData.type) && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Options (Hindi)
                    </label>
                    <div className="space-y-2">
                      {formData.options.map((_, i) => (
                        <RichQuestionField
                          compact
                          key={i}
                          id={`option-hi-${i}`}
                          label={`Option ${i < 26 ? String.fromCharCode(65 + i) : i + 1} (Hindi)`}
                          ariaLabel={`Option ${i < 26 ? String.fromCharCode(65 + i) : i + 1} (Hindi)`}
                          value={formData.optionsHi?.[i] ?? ""}
                          placeholder="Hindi option"
                          onChange={(value) => {
                            const newOptsHi = [...(formData.optionsHi || [])];
                            newOptsHi[i] = value;
                            setFormData({ ...formData, optionsHi: newOptsHi });
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                <RichQuestionField
                  id="explanation"
                  label="Explanation"
                  value={formData.explanation}
                  onChange={(explanation) =>
                    setFormData((previous) => ({ ...previous, explanation }))
                  }
                />
                <RichQuestionField
                  id="question-hindi-explanation"
                  label="Explanation (Hindi)"
                  value={formData.explanationHi ?? ""}
                  onChange={(explanationHi) =>
                    setFormData((previous) => ({ ...previous, explanationHi }))
                  }
                />
              </div>
            )}

            {/* Metadata Tab */}
            {activeTab === "metadata" && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  {!practice && (
                    <div>
                      <label
                        htmlFor="question-format"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                      >
                        Question Format
                      </label>
                      <select
                        id="question-format"
                        value={formData.questionFormat || ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            questionFormat: e.target.value,
                          })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                      >
                        {QUESTION_FORMATS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label
                      htmlFor="difficulty"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Difficulty
                    </label>
                    <select
                      id="difficulty"
                      value={formData.difficulty}
                      onChange={(e) =>
                        setFormData({ ...formData, difficulty: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    >
                      {DIFFICULTY_LEVELS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="marks"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Marks (+)
                    </label>
                    <input
                      id="marks"
                      type="number"
                      step="0.5"
                      min="0"
                      value={formData.marks}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          marks: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="negative-marks"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Negative Marks (-)
                    </label>
                    <input
                      id="negative-marks"
                      type="number"
                      step="0.25"
                      min="0"
                      value={formData.negativeMarks}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          negativeMarks: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {!practice && (
                    <div>
                      <label
                        htmlFor="status"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                      >
                        Status
                      </label>
                      <select
                        id="status"
                        value={formData.status}
                        onChange={(e) =>
                          setFormData({ ...formData, status: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                      >
                        {STATUS_OPTIONS.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label
                      htmlFor="tags"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Tags
                    </label>
                    <input
                      id="tags"
                      type="text"
                      value={
                        Array.isArray(formData.tags)
                          ? formData.tags.join(", ")
                          : (formData.tags ?? "")
                      }
                      onChange={(e) =>
                        setFormData((previous) => ({
                          ...previous,
                          tags: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                      placeholder="ssc-cgl, tier1, previous-year"
                    />
                    <p className="text-xs text-gray-500 mt-1">
                      Comma-separated tags
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="image-url"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                    >
                      Image URL
                    </label>
                    <input
                      id="image-url"
                      type="url"
                      value={formData.imageUrl || ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        setFormData({ ...formData, imageUrl: v });
                        if (v && !isSafeImageUrl(v)) {
                          setImageError(
                            "Unsafe image URL blocked (only http/https and safe data images allowed)",
                          );
                        } else {
                          setImageError("");
                        }
                      }}
                      className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 ${imageError ? "border-red-300 bg-red-50" : "border-gray-300"}`}
                      placeholder="https://example.com/question-image.png"
                    />
                    {imageError ? (
                      <p className="text-xs text-red-600 mt-1 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> {imageError}
                      </p>
                    ) : (
                      <p className="text-xs text-gray-500 mt-1">
                        URL to an image displayed with the question
                      </p>
                    )}
                    {formData.imageUrl && isSafeImageUrl(formData.imageUrl) && (
                      <div className="mt-2 rounded-lg overflow-hidden border">
                        <img
                          loading="lazy"
                          decoding="async"
                          src={formData.imageUrl}
                          alt="Preview"
                          className="max-h-32 w-full object-contain bg-gray-50"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                            setImageError("Image failed to load");
                          }}
                        />
                      </div>
                    )}
                  </div>
                  {!practice && (
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label
                          htmlFor="passage"
                          className="block text-sm font-medium text-gray-700"
                        >
                          Passage
                        </label>
                        {onOpenPassages && (
                          <button
                            type="button"
                            onClick={onOpenPassages}
                            className="text-xs font-semibold text-indigo-600 hover:underline cursor-pointer"
                          >
                            Manage Passages
                          </button>
                        )}
                      </div>
                      <select
                        id="passage"
                        value={formData.passageId || ""}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (!raw) {
                            setFormData({ ...formData, passageId: null });
                            return;
                          }
                          // UUID-safe: keep string if not pure integer
                          const isInt = /^-?\d+$/.test(raw);
                          setFormData({
                            ...formData,
                            passageId: isInt ? parseInt(raw, 10) : raw,
                          });
                        }}
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                      >
                        <option value="">
                          No passage (standalone question)
                        </option>
                        {passageMissing && (
                          <option value={savedPassage}>
                            Saved passage #{savedPassage} (not in this list)
                          </option>
                        )}
                        {passageOptions.map((p) => (
                          <option key={p._id || p.id} value={p._id || p.id}>
                            {p.title || p.name || `Passage #${p._id || p.id}`}
                          </option>
                        ))}
                      </select>
                      <p className="text-xs text-gray-500 mt-1">
                        Link this question to a reading passage
                      </p>
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="question-hint"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                  >
                    Hint (Optional)
                  </label>
                  <input
                    id="question-hint"
                    type="text"
                    value={formData.hint || ""}
                    onChange={(e) =>
                      setFormData({ ...formData, hint: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    placeholder="Optional hint or formula clue for learners"
                  />
                </div>
              </div>
            )}
          </fieldset>
        </form>

        {saveIssues.length > 0 && (
          <ul
            role="alert"
            aria-label="Question save issues"
            className="max-h-24 list-disc overflow-auto bg-amber-50 py-2 pl-8 pr-4 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100"
          >
            {saveIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        {/* Footer */}
        <div className="px-3 sm:px-6 py-2.5 sm:py-4 border-t border-gray-200 dark:border-gray-700 flex shrink-0 flex-wrap justify-end gap-2 sm:gap-3 [&>button]:min-h-10">
          <button
            type="button"
            onClick={(event) => {
              close(event);
            }}
            disabled={pending}
            className="px-4 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          {practice && (
            <button
              type="button"
              disabled={pending}
              onClick={(event) => handleSubmit(event, "draft")}
              className="px-4 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg hover:bg-gray-50 disabled:opacity-50"
            >
              Save as Draft
            </button>
          )}
          <button
            type="button"
            onClick={(event) => handleSubmit(event)}
            disabled={pending}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {pending ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                Saving...
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                {editingId ? "Update" : practice ? "Publish" : "Create"}{" "}
                Question
              </>
            )}
          </button>
        </div>
      </div>
    </DialogSurface>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
}
