import { useAccessibleDialog } from "@trstprep/shared-hooks/useAccessibleDialog.js";
import { useId } from "react";
import { createPortal } from "react-dom";
import { History, X } from "lucide-react";

export default function RecordHistoryDrawer({
  title,
  description,
  onClose,
  children,
  footer,
}) {
  const titleId = useId();
  const dialogRef = useAccessibleDialog({ onDismiss: onClose });
  return createPortal(
    <div
      className="fixed inset-0 z-[100100] flex justify-end bg-black/50"
      onClick={onClose}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex h-full w-full max-w-xl flex-col bg-white shadow-xl dark:bg-gray-900"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 border-b p-4 dark:border-gray-800">
          <div>
            <h2 id={titleId} className="flex items-center gap-2 font-semibold">
              <History
                aria-hidden="true"
                className="h-5 w-5 text-indigo-600 dark:text-indigo-400"
              />
              {title}
            </h2>
            {description && (
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                {description}
              </p>
            )}
          </div>
          <button
            data-dialog-initial-focus
            type="button"
            aria-label={`Close ${title}`}
            onClick={onClose}
            className="rounded-lg p-2 hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
        {footer && (
          <footer className="border-t p-4 dark:border-gray-800">
            {footer}
          </footer>
        )}
      </section>
    </div>,
    document.body,
  );
}
