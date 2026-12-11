import { useState } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { savedReservationCategory } from "../../../shared/utils/reservationCategory.js";
import { api } from "../../../shared/lib/dataService";

export default function ExamReadinessGauge({
  className = "",
  category,
  userId,
}) {
  const [selectedId, setSelectedId] = useState("");
  const selectedCategory = savedReservationCategory(category);
  const benchmarks = useQuery({
    queryKey: ["exam-readiness-benchmarks", userId],
    queryFn: async () =>
      (await api.get("/api/intelligence/exam-readiness/priors")).data.data,
    enabled: Boolean(selectedCategory),
    staleTime: 5 * 60_000,
  });
  const choices = (benchmarks.data ?? []).filter((paper) =>
    paper.categories.includes(selectedCategory),
  );
  const benchmarkId = choices.some((paper) => String(paper.id) === selectedId)
    ? selectedId
    : String(choices[0]?.id ?? "");
  const readiness = useQuery({
    queryKey: ["exam-readiness", userId, benchmarkId, selectedCategory],
    enabled: Boolean(benchmarkId && selectedCategory),
    queryFn: async () => {
      const params = new URLSearchParams({
        benchmarkId,
        category: selectedCategory,
      });
      return (await api.get(`/api/intelligence/exam-readiness?${params}`)).data
        .data;
    },
    staleTime: 5 * 60_000,
  });
  const stats = readiness.data;

  return (
    <section
      className={`space-y-3 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 ${className}`}
    >
      <h2 className="font-bold">Exam Readiness &amp; Cutoff Benchmark</h2>
      {!selectedCategory ? (
        <p className="text-sm">
          <Link
            className="font-semibold text-indigo-600 dark:text-indigo-300"
            to="/dashboard?tab=personal"
          >
            Choose a category in your profile
          </Link>{" "}
          to see configured cutoff benchmarks.
        </p>
      ) : benchmarks.isError ? (
        <p role="status" className="text-sm">
          Cutoff benchmarks could not be loaded.{" "}
          <button
            type="button"
            onClick={() => benchmarks.refetch()}
            className="underline"
          >
            Retry
          </button>
        </p>
      ) : benchmarks.isLoading ? (
        <p role="status" className="text-sm">
          Loading cutoff benchmarks…
        </p>
      ) : choices.length === 0 ? (
        <p className="text-sm">
          No published comparison papers with a configured {selectedCategory}{" "}
          cutoff.
        </p>
      ) : (
        <>
          <label className="block text-sm">
            Comparison paper
            <select
              aria-label="Comparison paper"
              value={benchmarkId}
              onChange={(event) => setSelectedId(event.target.value)}
              className="ms-2 max-w-full rounded border bg-transparent p-1"
            >
              {choices.map((paper) => (
                <option key={paper.id} value={paper.id}>
                  {paper.label}
                </option>
              ))}
            </select>
          </label>
          <p className="text-sm">Category: {selectedCategory}</p>
          {readiness.isError ? (
            <p role="status" className="text-sm">
              Comparison could not be loaded.{" "}
              <button
                type="button"
                onClick={() => readiness.refetch()}
                className="underline"
              >
                Retry
              </button>
            </p>
          ) : readiness.isLoading ? (
            <p role="status" className="text-sm">
              Loading your completed attempts…
            </p>
          ) : stats?.status === "measured" ? (
            <div className="space-y-1 rounded-xl bg-gray-50 p-3 text-sm dark:bg-gray-900">
              <p>
                Average on this paper:{" "}
                <strong>
                  {stats.averageScore} / {stats.totalMarks}
                </strong>
              </p>
              <p>
                Configured cutoff: <strong>{stats.targetCutoff}</strong>
              </p>
              <p>
                Margin: <strong>{stats.cutoffMargin}</strong>
              </p>
              {stats.accuracy !== null && (
                <p>
                  Answer accuracy: <strong>{stats.accuracy}%</strong>
                </p>
              )}
              <p className="text-xs">
                Based on {stats.attempts} recent attempts on the same paper
                revision, not a prediction of selection or official rank.
              </p>
            </div>
          ) : stats?.status === "insufficient-attempts" ? (
            <p className="text-sm">
              Complete at least {stats.minimumAttempts} attempts on this paper
              revision to compare your average. Completed: {stats.attempts}.
            </p>
          ) : (
            <p className="text-sm">
              This cutoff benchmark is no longer available.
            </p>
          )}
        </>
      )}
    </section>
  );
}

ExamReadinessGauge.propTypes = {
  className: PropTypes.string,
  category: PropTypes.string,
  userId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
};
