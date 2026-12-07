import { useContext, useEffect, useState } from "react";
import RecordHistoryDrawer from "./RecordHistoryDrawer";
import { Link } from "react-router-dom";
import { History } from "lucide-react";
import { AuthContext } from "../../providers/AuthContext";
import { hasPermission } from "../../lib/rbac";
import { apiClient } from "../../lib/dataService";

export default function AuditHistoryButton({ entityType, recordId, label }) {
  const auth = useContext(AuthContext);
  const permissions = Array.isArray(auth?.user?.permissions)
    ? auth.user.permissions
    : [];
  const allowed = hasPermission(permissions, "audit:view");
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(null);
  const search = new URLSearchParams({
    entity_type: entityType,
    entity_id: String(recordId),
  }).toString();
  const visible = allowed && recordId != null && open;

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    apiClient
      .get(`/admin/audit-logs?${search}&limit=10`, {
        signal: controller.signal,
      })
      .then((response) => {
        if (!controller.signal.aborted)
          setState({
            search,
            rows: Array.isArray(response.data?.data) ? response.data.data : [],
          });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ search, error: true });
      });
    return () => controller.abort();
  }, [search, visible]);

  if (!allowed || recordId == null) return null;
  const data = state?.search === search ? state : null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setState(null);
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold dark:border-gray-700"
      >
        <History className="h-4 w-4" /> Audit History
      </button>
      {visible && (
        <RecordHistoryDrawer
          title="Audit History"
          description={label}
          onClose={() => setOpen(false)}
          footer={
            <Link
              to={`/admin/audit-trail?${search}`}
              onClick={() => setOpen(false)}
              className="text-sm font-semibold text-indigo-600 dark:text-indigo-400"
            >
              Open Audit Center
            </Link>
          }
        >
          {!data && <p role="status">Loading history…</p>}
          {data?.error && (
            <p role="alert">Audit history could not be loaded.</p>
          )}
          {data?.rows?.length === 0 && <p>No audit events for this record.</p>}
          <ul className="divide-y dark:divide-gray-800">
            {data?.rows?.map((row) => (
              <li key={row.id} className="py-3">
                <p className="text-sm font-medium">
                  {row.description || row.action}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {[
                    row.user_name,
                    row.timestamp && new Date(row.timestamp).toLocaleString(),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        </RecordHistoryDrawer>
      )}
    </>
  );
}
