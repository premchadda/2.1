import { useState } from "react";
import PropTypes from "prop-types";
import { BookOpen, ChevronDown, ChevronUp } from "lucide-react";
import MathRenderer from "./MathRenderer";
import sanitizeHtml from "../lib/sanitizeHtml";
import { renderClozeBlanks } from "@trstprep/shared-config";

/**
 * Shared passage / common-context panel.
 * Used by the test interface, review, practice and saved-question views so a
 * passage is rendered exactly once per group with identical rules.
 */
const PassagePanel = ({
  passage,
  passageHi = null,
  passageUnavailable = false,
  language = "en",
  title,
  defaultOpen = true,
  collapsible = true,
  className = "",
}) => {
  const [open, setOpen] = useState(defaultOpen);

  const rawPassage = language === "hi" && passageHi ? passageHi : passage;
  if (!rawPassage) {
    if (!passageUnavailable) return null;
    return (
      <section
        className={`mb-3 rounded-lg border border-dashed border-amber-300 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 ${className}`}
        aria-label="Passage unavailable"
      >
        {language === "hi"
          ? "इस प्रयास के लिए मूल गद्यांश उपलब्ध नहीं है।"
          : "The original passage for this attempt is unavailable."}
      </section>
    );
  }
  const content = sanitizeHtml(renderClozeBlanks(String(rawPassage)));

  return (
    <section
      className={`mb-3 rounded-lg border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 ${className}`}
      aria-label="Passage"
    >
      <button
        type="button"
        onClick={() => collapsible && setOpen((value) => !value)}
        className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300 ${collapsible ? "cursor-pointer" : "cursor-default"}`}
        aria-expanded={open}
      >
        <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{title || "Passage"}</span>
        {collapsible &&
          (open ? (
            <ChevronUp
              className="ml-auto h-4 w-4 shrink-0"
              aria-hidden="true"
            />
          ) : (
            <ChevronDown
              className="ml-auto h-4 w-4 shrink-0"
              aria-hidden="true"
            />
          ))}
      </button>
      {open && (
        <div className="max-h-[45vh] overflow-y-auto border-t border-amber-200/60 dark:border-amber-900/40 px-3 py-3 text-sm leading-relaxed text-gray-800 dark:text-gray-200 md:max-h-[55vh]">
          <MathRenderer text={content} />
        </div>
      )}
    </section>
  );
};

PassagePanel.propTypes = {
  passage: PropTypes.string,
  passageHi: PropTypes.string,
  passageUnavailable: PropTypes.bool,
  language: PropTypes.string,
  title: PropTypes.string,
  defaultOpen: PropTypes.bool,
  collapsible: PropTypes.bool,
  className: PropTypes.string,
};

export default PassagePanel;
