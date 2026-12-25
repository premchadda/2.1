import { useId } from "react";
import { useAccessibleDialog } from "@trstprep/shared-hooks/useAccessibleDialog.js";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { twMerge } from "tailwind-merge";

const sizes = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-[95vw] sm:max-w-xl",
  "2xl": "max-w-[95vw] sm:max-w-2xl",
  full: "max-w-full mx-4",
};

function Modal({
  isOpen,
  onClose,
  title,
  children,
  size = "md",
  showClose = true,
  closeOnOverlay = true,
  className = "",
}) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useAccessibleDialog({ open: isOpen, onDismiss: onClose });

  if (!isOpen) return null;

  const modalContent = (
    <div className="fixed inset-0 z-[99990] overflow-y-auto overscroll-contain">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-sm animate-fade-in"
        onClick={closeOnOverlay ? onClose : undefined}
      />
      <div className="relative min-h-full flex items-center justify-center p-3 sm:p-4">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
          aria-label={title ? undefined : "Dialog"}
          aria-describedby={bodyId}
          tabIndex={-1}
          className={twMerge(
            "relative w-full my-2 max-h-[calc(100vh-1.5rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col bg-white dark:bg-gray-800 rounded-2xl shadow-elevated border border-gray-200 dark:border-gray-700 animate-scale-in",
            sizes[size] || sizes.md,
            className,
          )}
        >
          {(title || showClose) && (
            <div className="shrink-0 flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-700">
              {title && (
                <h2
                  id={titleId}
                  className="text-lg font-bold text-gray-900 dark:text-white break-anywhere"
                >
                  {title}
                </h2>
              )}
              {showClose && (
                <button
                  type="button"
                  aria-label="Close dialog"
                  onClick={onClose}
                  className="p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                >
                  <X
                    className="w-5 h-5 text-gray-500 dark:text-gray-400"
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
          )}
          <div
            id={bodyId}
            className="px-6 py-4 overflow-y-auto overscroll-contain min-h-0"
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
}

export { Modal };
export default Modal;
