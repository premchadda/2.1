import { useRef, useState } from "react";
import MathRenderer from "../../../../shared/components/MathRenderer";
import {
  clozeBlankToken,
  nextClozeBlankKey,
  renderClozeBlanks,
} from "@trstprep/shared-config";

const formats = [
  { label: "Bold", before: "<strong>", after: "</strong>" },
  { label: "Italic", before: "<em>", after: "</em>" },
  { label: "Underline", before: "<u>", after: "</u>" },
  { label: "Highlight", before: "<mark>", after: "</mark>" },
  { label: "Strikethrough", before: "<s>", after: "</s>" },
  { label: "Superscript", before: "<sup>", after: "</sup>" },
  { label: "Subscript", before: "<sub>", after: "</sub>" },
  { label: "Bullet list", before: "<ul><li>", after: "</li></ul>" },
  { label: "Numbered list", before: "<ol><li>", after: "</li></ol>" },
  { label: "Inline math", before: "\\(", after: "\\)" },
  { label: "Display math", before: "\\[", after: "\\]" },
  { label: "Link", kind: "link" },
  { label: "Image", kind: "image" },
  { label: "Table", kind: "table" },
  { label: "Cloze blank", kind: "blank" },
];

const compactFormatLabels = new Set([
  "Bold",
  "Italic",
  "Underline",
  "Highlight",
  "Superscript",
  "Subscript",
  "Inline math",
]);
const compactFormats = formats.filter((format) =>
  compactFormatLabels.has(format.label),
);
const compactShortLabels = {
  Bold: "B",
  Italic: "I",
  Underline: "U",
  Highlight: "H",
  Superscript: "Sup",
  Subscript: "Sub",
  "Inline math": "$",
};

export default function RichQuestionField({
  id,
  label,
  value = "",
  onChange,
  required = false,
  rows = 4,
  placeholder,
  action,
  compact = false,
  ariaLabel,
}) {
  const input = useRef(null);
  const [showPreview, setShowPreview] = useState(false);

  function applyFormat(format) {
    const field = input.current;
    if (!field) return;
    const { selectionStart: start, selectionEnd: end } = field;
    let before = format.before || "";
    let after = format.after || "";
    const sanitizePromptUrl = (raw) => {
      const trimmed = String(raw || "").trim();
      if (!trimmed) return null;
      if (
        !/^(?:https?:\/\/|\/)/i.test(trimmed) ||
        /^\s*(?:javascript|vbscript|data|file):/i.test(trimmed)
      ) {
        return null;
      }
      return trimmed
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    };
    if (format.kind === "link") {
      const rawUrl =
        typeof window !== "undefined"
          ? window.prompt("Link URL", "https://")
          : null;
      const url = sanitizePromptUrl(rawUrl);
      if (!url) return;
      before = `<a href="${url}">`;
      after = "</a>";
    } else if (format.kind === "image") {
      const rawUrl =
        typeof window !== "undefined"
          ? window.prompt("Image URL", "https://")
          : null;
      const url = sanitizePromptUrl(rawUrl);
      if (!url) return;
      before = `<img src="${url}" alt="">`;
      after = "";
    } else if (format.kind === "table") {
      before =
        "<table><tbody><tr><td>Cell</td><td>Cell</td></tr><tr><td>Cell</td><td>Cell</td></tr></tbody></table>";
      after = "";
    } else if (format.kind === "blank") {
      before = clozeBlankToken(nextClozeBlankKey(field.value));
      after = "";
    }
    // setRangeText also gives keyboard users a caret inside empty markup.
    field.setRangeText(
      before + field.value.slice(start, end) + after,
      start,
      end,
    );
    field.focus();
    field.setSelectionRange(start + before.length, end + before.length);
    onChange(field.value);
  }

  if (compact) {
    return (
      <div className="flex-1 min-w-0">
        <div
          role="group"
          aria-label={(ariaLabel || label || "Option") + " formatting"}
          className="flex flex-wrap gap-0.5 mb-1"
        >
          {compactFormats.map((format) => (
            <button
              key={format.label}
              type="button"
              aria-label={format.label}
              title={format.label}
              onClick={() => applyFormat(format)}
              className="rounded border border-gray-200 px-1.5 py-0.5 text-[10px] font-bold text-gray-700 hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
            >
              {compactShortLabels[format.label] || format.label}
            </button>
          ))}
        </div>
        <input
          ref={input}
          id={id}
          type="text"
          aria-label={ariaLabel || label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 dark:bg-gray-900 dark:text-gray-100"
          placeholder={placeholder}
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-sm font-medium text-gray-700 dark:text-gray-300"
        >
          {label}
          {required && <span className="ml-1 text-red-500">*</span>}
        </label>
        {action}
      </div>
      <div
        role="group"
        aria-label={label + " formatting"}
        className="flex flex-wrap gap-1"
      >
        {formats.map((format) => (
          <button
            key={format.label}
            type="button"
            onClick={() => applyFormat(format)}
            className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            {format.label}
          </button>
        ))}
      </div>
      <textarea
        ref={input}
        id={id}
        required={required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        className="w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
        placeholder={placeholder}
      />
      <div className="rounded-lg border border-gray-200 px-3 py-2 dark:border-gray-700">
        <button
          type="button"
          className="text-xs font-medium text-gray-700 dark:text-gray-300"
          aria-expanded={showPreview}
          aria-controls={id + "-preview"}
          onClick={() => setShowPreview((previous) => !previous)}
        >
          Preview {label.toLowerCase()}
        </button>
        <div id={id + "-preview"} hidden={!showPreview}>
          {showPreview &&
            (value ? (
              <MathRenderer
                content={renderClozeBlanks(value)}
                className="mt-2 overflow-auto text-sm text-gray-900 dark:text-gray-100"
              />
            ) : (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                Enter content to preview it.
              </p>
            ))}
        </div>
      </div>
    </div>
  );
}
