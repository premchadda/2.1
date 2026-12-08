import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { testsAPI } from "../../../shared/lib/testsAPI.js";

export default function SpeedDrillCatalog() {
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["practice", "published-speed-drills"],
    queryFn: async () => {
      const result = await testsAPI.getByTag("speed-drill", { limit: 12 });
      return result.data?.data;
    },
    staleTime: 5 * 60 * 1000,
  });
  const drills = (Array.isArray(data) ? data : []).filter(
    (test) =>
      test.seriesId &&
      test.id &&
      !test.isComingSoon &&
      Number(test.duration) > 0 &&
      Number(test.totalQuestions) > 0,
  );

  return (
    <section
      aria-labelledby="speed-drills-heading"
      className="max-w-6xl mx-auto px-4 py-5"
    >
      <h2 id="speed-drills-heading" className="text-xl font-bold">
        Timed Speed Drills
      </h2>
      {isPending ? (
        <p role="status">Loading published drills…</p>
      ) : isError ? (
        <p role="alert">
          Speed drills could not be loaded.{" "}
          <button className="underline" type="button" onClick={() => refetch()}>
            Retry
          </button>
        </p>
      ) : !drills.length ? (
        <p>No timed speed drills have been published yet.</p>
      ) : (
        <ul className="grid gap-3 mt-3 sm:grid-cols-2">
          {drills.map((test) => (
            <li key={test.id}>
              <Link
                className="block rounded-lg border border-slate-200 dark:border-slate-700 p-3 hover:border-indigo-500"
                to={`/test/${encodeURIComponent(test.seriesId)}/${encodeURIComponent(test.id)}/instructions`}
              >
                <span className="block font-semibold">{test.title}</span>
                <span className="text-sm">
                  {test.totalQuestions} questions · {test.duration} min
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
