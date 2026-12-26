import { useEffect, useMemo, useState } from "react";

/**
 * Keep native cards with real keyboard targets rather than fixed-height
 * virtualization (series descriptions wrap differently on mobile). Parent
 * state persists when opening/closing a drill-down, and only a changed filter
 * resets the page. A shrinking result set is clamped before rendering.
 */
export function useSeriesPagination(items, scopeKey) {
  const [requestedPage, setRequestedPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const page = Math.min(
    requestedPage,
    Math.max(1, Math.ceil(items.length / limit)),
  );
  useEffect(() => setRequestedPage(1), [scopeKey]);
  useEffect(() => {
    if (requestedPage !== page) setRequestedPage(page);
  }, [requestedPage, page]);
  const rows = useMemo(
    () => items.slice((page - 1) * limit, page * limit),
    [items, page, limit],
  );
  return {
    rows,
    page,
    limit,
    total: items.length,
    onPageChange: setRequestedPage,
    onLimitChange: (next) => {
      setLimit(next);
      setRequestedPage(1);
    },
  };
}
