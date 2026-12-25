// Exam shortcuts are document/window-level handlers. Check the rendered
// overlay state at dispatch time (including portals), not a snapshot held
// by the effect. Never consume an overlay's own Escape/Tab/arrow events.
const BLOCKING_OVERLAY = [
  '[role="dialog"][aria-modal="true"]',
  '[role="alertdialog"][aria-modal="true"]',
  "dialog[open]",
  "[data-exam-shortcuts-block]",
].join(",");

function isVisible(element) {
  const view = element.ownerDocument.defaultView;
  for (let node = element; node; node = node.parentElement) {
    if (
      node.hidden ||
      (node.getAttribute("aria-hidden") === "true" &&
        !node.hasAttribute("data-exam-shortcuts-block"))
    )
      return false;
    const style = view?.getComputedStyle(node);
    if (style?.display === "none" || style?.visibility === "hidden")
      return false;
  }
  return true;
}

export function shouldSkipExamShortcut(event) {
  if (event.defaultPrevented || event.isComposing) return true;
  const target = event.target;
  if (
    target?.isContentEditable ||
    target?.closest?.(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="dialog"], [role="alertdialog"]',
    )
  )
    return true;

  const doc =
    target?.ownerDocument ??
    (target?.nodeType === 9 ? target : null) ??
    event.view?.document ??
    (typeof document !== "undefined" ? document : null);
  return Boolean(
    doc && [...doc.querySelectorAll(BLOCKING_OVERLAY)].some(isVisible),
  );
}
