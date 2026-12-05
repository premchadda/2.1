import { useRef, useState } from "react";
import MathRenderer from "../../../../shared/components/MathRenderer";

const formats = [
  { label: "Bold", before: "<strong>", after: "</strong>" },
  { label: "Italic", before: "<em>", after: "</em>" },
  { label: "Bullet list", before: "<ul><li>", after: "</li></ul>" },
  { label: "Inline math", before: "\\(", after: "\\)" },
  { label: "Display math", before: "\\[", after: "\\]" },
];

export default function RichQuestionField({
  id,
  label,
  value = "",
  onChange,
  required = false,
  rows = 4,
  placeholder,
  action,
}) {
  const input = useRef(null);
  const [showPreview, setShowPreview] = useState(false);

  function applyFormat({ before, after }) {
    const field = input.current;
    const { selectionStart: start, selectionEnd: end } = field;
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
                content={value}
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
