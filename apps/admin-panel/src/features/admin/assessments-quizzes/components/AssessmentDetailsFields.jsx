import { useId } from "react";
import { DIFFICULTY_LEVELS } from "../../../../shared/config/difficultyConfig.js";

const labelStyle =
  "mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300 sm:text-sm";
const fieldStyle =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-900 dark:text-white";

export function AssessmentDetailsFields({
  title,
  description,
  onTitle,
  onDescription,
  titleLabel = "Title",
  titlePlaceholder,
}) {
  const id = useId();
  return (
    <>
      <div className="sm:col-span-2">
        <label htmlFor={`${id}-title`} className={labelStyle}>
          {titleLabel}{" "}
          <span aria-hidden="true" className="text-red-600">
            *
          </span>
        </label>
        <input
          id={`${id}-title`}
          required
          value={title}
          onChange={(event) => onTitle(event.target.value)}
          placeholder={titlePlaceholder}
          className={fieldStyle}
        />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor={`${id}-description`} className={labelStyle}>
          Description
        </label>
        <textarea
          id={`${id}-description`}
          rows={2}
          value={description ?? ""}
          onChange={(event) => onDescription(event.target.value)}
          className={fieldStyle}
        />
      </div>
    </>
  );
}

export function AssessmentDifficultyField({
  value,
  onChange,
  includeVeryHard = false,
}) {
  const id = useId();
  const levels = includeVeryHard
    ? DIFFICULTY_LEVELS
    : DIFFICULTY_LEVELS.filter((level) => level.value !== "very_hard");
  return (
    <div>
      <label htmlFor={id} className={labelStyle}>
        Difficulty
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={fieldStyle}
      >
        {levels.map((level) => (
          <option key={level.value} value={level.value}>
            {level.label}
          </option>
        ))}
      </select>
    </div>
  );
}
