import { ArrowDown, ArrowUp, CheckCircle, Plus, X } from "lucide-react";
import { moveOption } from "./questionOptionEdits";
import RichQuestionField from "./RichQuestionField";

// Option Editor Component
export const OptionEditor = ({
  options,
  correctOption,
  onChange,
  onCorrectChange,
  onOptionOrderChange,
  type,
}) => {
  const labels = options.map((_, index) =>
    index < 26 ? String.fromCharCode(65 + index) : String(index + 1),
  );
  const minOptions = 2;
  const isTrueFalse = type === "true_false" || type === "true-false";
  const canReorder = onOptionOrderChange && !isTrueFalse;

  if (type === "numeric") {
    return (
      <div>
        <label
          htmlFor="correct-answer-numerical"
          className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
        >
          Correct Answer (Numerical)
        </label>
        <input
          id="correct-answer-numerical"
          type="text"
          inputMode="decimal"
          value={correctOption ?? ""}
          onChange={(e) => onCorrectChange(e.target.value)}
          className="w-full px-3 py-2 bg-white dark:bg-gray-700 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500"
          placeholder="Enter numerical value, decimal, or range (e.g. 42, 3.14, 1.5-2.0)"
        />
      </div>
    );
  }

  if (type === "descriptive") {
    return (
      <div>
        <label
          htmlFor="model-answer"
          className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
        >
          Model Answer
        </label>
        <textarea
          id="model-answer"
          value={correctOption || ""}
          onChange={(e) => onCorrectChange(e.target.value)}
          rows={4}
          className="w-full px-3 py-2 bg-white dark:bg-gray-700 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500"
          placeholder="Enter the model answer for reference"
        />
      </div>
    );
  }

  const isMultiple = type === "msq";
  const selections = isMultiple
    ? Array.isArray(correctOption)
      ? correctOption.map(Number)
      : []
    : correctOption == null || correctOption === ""
      ? []
      : [Number(correctOption)];

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        Options <span className="text-red-500">*</span>
        <span className="text-xs text-gray-500 dark:text-gray-400 font-normal ml-2">
          {type === "msq"
            ? "(Select each correct answer)"
            : "(Select the correct answer)"}
        </span>
      </label>
      <div className="space-y-2">
        {options.map((option, index) => {
          const isCorrect = selections.includes(index);
          return (
            <div
              key={index}
              className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-gray-100 p-2 dark:border-gray-800 sm:flex sm:border-0 sm:p-0"
            >
              <button
                type="button"
                aria-label={`Mark Option ${labels[index]} as correct`}
                aria-pressed={isCorrect}
                onClick={() =>
                  onCorrectChange(
                    isMultiple
                      ? isCorrect
                        ? selections.filter((value) => value !== index)
                        : [...selections, index]
                      : index,
                  )
                }
                className={`h-10 w-10 rounded-full border-2 sm:h-6 sm:w-6 flex items-center justify-center flex-shrink-0 transition-colors ${
                  isCorrect
                    ? "bg-green-600 border-green-600 text-white"
                    : "border-gray-300 dark:border-gray-600 hover:border-indigo-400"
                }`}
              >
                {isCorrect && <CheckCircle className="w-4 h-4" />}
              </button>
              <span className="text-sm font-medium text-gray-500 dark:text-gray-400 w-6">
                {labels[index]}
              </span>
              <div className="col-span-3 row-start-2 min-w-0 sm:flex-1">
                <RichQuestionField
                  compact
                  id={`option-${index}`}
                  label={`Option ${labels[index]}`}
                  ariaLabel={`Option ${labels[index]}`}
                  value={option}
                  placeholder={`Option ${labels[index]}`}
                  onChange={(value) => {
                    const newOptions = [...options];
                    newOptions[index] = value;
                    onChange(newOptions);
                  }}
                />
              </div>
              {canReorder && (
                <div className="col-start-3 row-start-1 flex shrink-0 flex-wrap gap-1 text-gray-500 dark:text-gray-400 [&>button]:grid [&>button]:h-10 [&>button]:w-10 [&>button]:place-items-center sm:[&>button]:h-7 sm:[&>button]:w-7">
                  <button
                    type="button"
                    aria-label={`Move Option ${labels[index]} up`}
                    disabled={index === 0}
                    onClick={() =>
                      onOptionOrderChange(moveOption(options, index, index - 1))
                    }
                    className="p-1 disabled:opacity-30"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move Option ${labels[index]} down`}
                    disabled={index === options.length - 1}
                    onClick={() =>
                      onOptionOrderChange(moveOption(options, index, index + 1))
                    }
                    className="p-1 disabled:opacity-30"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove Option ${labels[index]}`}
                    disabled={options.length <= minOptions}
                    onClick={() =>
                      onOptionOrderChange(
                        options.map((_, i) => i).filter((i) => i !== index),
                      )
                    }
                    className="p-1 disabled:opacity-30"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!isTrueFalse && (
        <button
          type="button"
          onClick={() =>
            onOptionOrderChange
              ? onOptionOrderChange([...options.map((_, index) => index), -1])
              : onChange([...options, ""])
          }
          className="mt-3 text-sm text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 flex items-center gap-1"
        >
          <Plus className="w-4 h-4" /> Add Option
        </button>
      )}
    </div>
  );
};
