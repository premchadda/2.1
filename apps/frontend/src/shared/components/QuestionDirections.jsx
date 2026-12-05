import PropTypes from "prop-types";
import MathRenderer from "./MathRenderer";
import sanitizeHtml from "../lib/sanitizeHtml";
import { renderClozeBlanks } from "@trstprep/shared-config";

/**
 * Separate instruction line shown above the question stem.
 * Shared by the test interface, live/PYP interfaces, practice, review,
 * solutions and bookmarks so directions render identically everywhere.
 */
const QuestionDirections = ({
  directions,
  directionsHi = null,
  language = "en",
  className = "",
}) => {
  const text = language === "hi" && directionsHi ? directionsHi : directions;
  if (!text) return null;

  return (
    <div
      className={`mb-3 rounded-lg border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/30 px-3 py-2 text-sm leading-relaxed text-indigo-900 dark:text-indigo-100 ${className}`}
    >
      <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-indigo-500 dark:text-indigo-400">
        {language === "hi" ? "निर्देश" : "Directions"}:
      </span>
      <MathRenderer text={sanitizeHtml(renderClozeBlanks(String(text)))} />
    </div>
  );
};

QuestionDirections.propTypes = {
  directions: PropTypes.string,
  directionsHi: PropTypes.string,
  language: PropTypes.string,
  className: PropTypes.string,
};

export default QuestionDirections;
