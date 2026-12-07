import { Download, RefreshCw, Upload } from "lucide-react";

export function ImportAction({
  children,
  busy,
  disabled,
  onClick,
  type = "button",
}) {
  const Icon = busy ? RefreshCw : Upload;
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 sm:text-sm"
    >
      <Icon
        className={`h-4 w-4 ${busy ? "animate-spin" : ""}`}
        aria-hidden="true"
      />
      {busy ? "Importing…" : children}
    </button>
  );
}

export function ExportActions({ actions }) {
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map(({ label, onExport, description, primary = false }) => (
        <button
          key={label}
          type="button"
          onClick={onExport}
          title={description}
          className={`inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
            primary
              ? "border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700"
              : "border-gray-200 bg-white hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:hover:bg-gray-700"
          }`}
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}

export default function ImportExportPanel({
  title,
  exportDescription,
  exportActions,
  children,
}) {
  return (
    <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
      <h3 className="text-base font-bold">{title}</h3>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/50">
          <h4 className="text-sm font-semibold">Export</h4>
          {exportDescription && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {exportDescription}
            </p>
          )}
          <ExportActions actions={exportActions} />
        </div>
        {children && (
          <div className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/50">
            <h4 className="text-sm font-semibold">Import</h4>
            {children}
          </div>
        )}
      </div>
    </section>
  );
}
