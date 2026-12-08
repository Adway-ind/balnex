import { useEffect, useMemo, useState } from "react";

/**
 * Show a long list a page at a time. Search and filters still work on the
 * whole list; pass them as `resetKey` so a new search starts at page 1.
 */
export function usePaged(items, resetKey = "", pageSize = 50) {
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  // Stay on a page that exists after rows are removed.
  const current = Math.min(page, totalPages);

  const pageItems = useMemo(
    () => items.slice((current - 1) * pageSize, current * pageSize),
    [items, current, pageSize],
  );

  return {
    pageItems,
    page: current,
    totalPages,
    setPage,
    from: items.length ? (current - 1) * pageSize + 1 : 0,
    to: Math.min(current * pageSize, items.length),
    total: items.length,
  };
}
