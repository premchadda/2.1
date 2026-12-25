import { useAccessibleDialog } from "./useAccessibleDialog.js";

/**
 * Non-styling accessible wrapper for existing modal markup. It does not render
 * a portal: keep the caller's existing placement and backdrop behavior.
 */
export function DialogSurface({
  label,
  labelledBy,
  describedBy,
  onDismiss,
  dismissDisabled = false,
  closeOnBackdrop = false,
  children,
  ...rest
}) {
  const dialogRef = useAccessibleDialog({ onDismiss, dismissDisabled });
  return (
    <div
      {...rest}
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      tabIndex={-1}
      onClick={(event) => {
        rest.onClick?.(event);
        if (
          closeOnBackdrop &&
          !dismissDisabled &&
          event.target === event.currentTarget &&
          !event.defaultPrevented
        )
          onDismiss?.();
      }}
    >
      {children}
    </div>
  );
}
