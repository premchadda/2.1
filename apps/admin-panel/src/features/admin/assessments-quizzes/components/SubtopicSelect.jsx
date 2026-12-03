import { useEffect, useId, useState } from "react";
import api from "../../../../shared/lib/apiClient.js";

export default function SubtopicSelect({ topicId, value, onChange }) {
  const id = useId();
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!topicId) return;
    const controller = new AbortController();
    api
      .get("/admin/subtopics", {
        params: { topicId },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        const items = data?.data ?? data;
        setResult({ topicId, items: Array.isArray(items) ? items : [] });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({ topicId, items: [], failed: true });
      });
    return () => controller.abort();
  }, [topicId]);

  const current = result?.topicId === topicId ? result : null;
  const items = current?.items ?? [];
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-2">
        Subtopic
      </label>
      <select
        id={id}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || null)}
        disabled={!topicId || !current || current.failed}
        className="w-full px-3 py-2 bg-transparent border border-gray-300 dark:border-gray-600 rounded-lg"
      >
        <option value="">
          {current?.failed ? "Could not load subtopics" : "Select subtopic"}
        </option>
        {value &&
          !items.some(
            (item) => String(item.id ?? item._id) === String(value),
          ) && <option value={value}>Current subtopic</option>}
        {items.map((item) => (
          <option key={item.id ?? item._id} value={item.id ?? item._id}>
            {item.name ?? item.title}
          </option>
        ))}
      </select>
    </div>
  );
}
