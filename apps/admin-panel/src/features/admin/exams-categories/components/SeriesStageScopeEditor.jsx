import { useState } from "react";

const internalId = (item) => Number(item.numericId ?? item.id ?? item._id);
const hasInternalId = (item) => {
  const id = internalId(item);
  return Number.isSafeInteger(id) && id > 0;
};

export default function SeriesStageScopeEditor({
  value,
  onChange,
  series,
  stages,
}) {
  const [seriesId, setSeriesId] = useState("");
  const [stageId, setStageId] = useState("");
  const exact = Array.isArray(value);
  const alreadyAdded =
    exact &&
    value.some(
      (pair) =>
        Number(pair.seriesId ?? pair.series_id) === Number(seriesId) &&
        Number(pair.stageId ?? pair.stage_id) === Number(stageId),
    );
  const seriesById = new Map(
    series.map((item) => [internalId(item), item.title || item.name]),
  );
  const stagesById = new Map(
    stages.map((item) => [internalId(item), item.name || item.title]),
  );
  const selectClass =
    "w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-white";

  return (
    <fieldset className="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
      <legend className="px-1 text-sm font-medium">
        Series and stage availability
      </legend>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={exact}
          onChange={(event) => onChange(event.target.checked ? [] : null)}
        />
        Restrict to exact series and stage pairs
      </label>
      {exact && (
        <>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {value.length
              ? "Tests may use this category in the pairs listed below."
              : "No pairs selected. This category is unavailable for test assignment."}
          </p>
          {value.length > 0 && (
            <ul className="space-y-1 text-sm">
              {value.map((pair, index) => {
                const savedSeriesId = pair.seriesId ?? pair.series_id;
                const savedStageId = pair.stageId ?? pair.stage_id;
                const seriesLabel =
                  seriesById.get(Number(savedSeriesId)) ||
                  `Series ${savedSeriesId}`;
                const stageLabel =
                  stagesById.get(Number(savedStageId)) ||
                  `Stage ${savedStageId}`;
                return (
                  <li
                    key={`${savedSeriesId}:${savedStageId}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span>
                      {seriesLabel} / {stageLabel}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${seriesLabel} / ${stageLabel}`}
                      className="px-2 py-1 text-xs text-red-600 dark:text-red-400"
                      onClick={() =>
                        onChange(
                          value.filter((_, position) => position !== index),
                        )
                      }
                    >
                      Remove
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <select
              aria-label="Pair series"
              className={selectClass}
              value={seriesId}
              onChange={(event) => setSeriesId(event.target.value)}
            >
              <option value="">Select series</option>
              {series.filter(hasInternalId).map((item) => (
                <option key={internalId(item)} value={internalId(item)}>
                  {item.title || item.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Pair stage"
              className={selectClass}
              value={stageId}
              onChange={(event) => setStageId(event.target.value)}
            >
              <option value="">Select stage</option>
              {stages.filter(hasInternalId).map((item) => (
                <option key={internalId(item)} value={internalId(item)}>
                  {item.name || item.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!seriesId || !stageId || alreadyAdded}
              className="rounded-lg border border-indigo-300 px-3 py-1.5 text-sm text-indigo-700 disabled:opacity-40 dark:text-indigo-300"
              onClick={() => {
                onChange([
                  ...value,
                  { seriesId: Number(seriesId), stageId: Number(stageId) },
                ]);
                setStageId("");
              }}
            >
              Add pair
            </button>
          </div>
        </>
      )}
    </fieldset>
  );
}
