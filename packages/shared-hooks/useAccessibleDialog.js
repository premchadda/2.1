import { useEffect, useRef } from "react";

const FOCUSABLE = [
  "a[href]",
  "area[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "iframe",
  "[contenteditable]:not([contenteditable=false])",
  "[tabindex]",
].join(",");

const registries = new WeakMap();

/** Current keyboard-owning dialog, or null. Read-only for application-wide
 * shortcuts: background navigation must not open/close under a managed modal.
 * The registered focus surface can be an inner element of the semantic dialog.
 */
export function getActiveManagedDialog(
  doc = typeof document !== "undefined" ? document : null,
) {
  if (!doc) return null;
  const entries = registries.get(doc)?.entries;
  if (!entries?.length) return null;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].node.isConnected) return entries[i].node;
  }
  return null;
}

function isAvailable(element, container) {
  if (
    element.matches(":disabled, [disabled], [aria-disabled=true]") ||
    element.tabIndex < 0
  )
    return false;
  for (
    let node = element;
    node && node !== container;
    node = node.parentElement
  ) {
    if (
      node.hidden ||
      node.inert ||
      node.getAttribute("aria-hidden") === "true"
    )
      return false;
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    if (style?.display === "none" || style?.visibility === "hidden")
      return false;
  }
  return true;
}

function tabbables(container) {
  const elements = [...container.querySelectorAll(FOCUSABLE)].filter(
    (element) => isAvailable(element, container),
  );
  // Match native positive tabindex ordering before ordinary document order.
  return elements.sort(
    (a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity),
  );
}

function focusInside(entry, preferred = null) {
  const { node } = entry;
  const choices = tabbables(node);
  const requested =
    preferred ?? node.querySelector("[data-dialog-initial-focus]");
  const target =
    requested && choices.includes(requested) ? requested : (choices[0] ?? node);
  target.focus?.({ preventScroll: true });
}

function getRegistry(doc) {
  let registry = registries.get(doc);
  if (registry) return registry;
  const entries = [];
  registry = { entries, priorOverflow: null, detach: null };
  const top = () => entries.at(-1);

  // Only the topmost managed modal may consume Escape or wrap Tab.
  const onKeyDown = (event) => {
    const entry = top();
    if (!entry || event.defaultPrevented || event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!entry.options.current.dismissDisabled)
        entry.options.current.onDismiss?.();
      return;
    }
    if (event.key !== "Tab") return;
    const choices = tabbables(entry.node);
    const active = doc.activeElement;
    const first = choices[0];
    const last = choices.at(-1);
    if (!first) {
      event.preventDefault();
      entry.node.focus?.();
    } else if (
      !choices.includes(active) ||
      (event.shiftKey ? active === first : active === last)
    ) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus?.();
    }
  };
  let redirecting = false;
  const onFocusIn = (event) => {
    const entry = top();
    if (!entry || redirecting || entry.node.contains(event.target)) return;
    redirecting = true;
    try {
      focusInside(entry);
    } finally {
      redirecting = false;
    }
  };
  doc.addEventListener("keydown", onKeyDown);
  doc.addEventListener("focusin", onFocusIn);
  registry.detach = () => {
    doc.removeEventListener("keydown", onKeyDown);
    doc.removeEventListener("focusin", onFocusIn);
    registries.delete(doc);
  };
  registries.set(doc, registry);
  return registry;
}

/**
 * Attach to a conditionally rendered dialog element. The caller supplies
 * role, accessible name, aria-modal and tabIndex=-1. Keep existing visual
 * layout and backdrop policy. Nested managed dialogs share a keyboard stack;
 * changing busy state or callback identity never moves focus.
 */
export function useAccessibleDialog({
  open = true,
  onDismiss,
  dismissDisabled = false,
  lockScroll = true,
} = {}) {
  const ref = useRef(null);
  const options = useRef({ onDismiss, dismissDisabled });
  useEffect(() => {
    options.current = { onDismiss, dismissDisabled };
  }, [onDismiss, dismissDisabled]);

  useEffect(() => {
    const node = ref.current;
    if (!open || !node) return;
    const doc = node.ownerDocument;
    const registry = getRegistry(doc);
    const previous = doc.activeElement;
    const entry = { node, options, lockScroll, previous };

    if (lockScroll && !registry.entries.some((item) => item.lockScroll)) {
      registry.priorOverflow = doc.body.style.overflow;
      doc.body.style.overflow = "hidden";
    }
    // Child effects can mount before their ancestor. Insert an ancestor
    // underneath a descendant already registered in the same commit.
    const descendant = registry.entries.findIndex((item) =>
      node.contains(item.node),
    );
    if (descendant >= 0) {
      // The descendant's effect may already have moved focus inside the
      // newly mounted ancestor. Preserve its pre-open external trigger so
      // closing the ancestor later does not try to focus a removed child.
      const child = registry.entries[descendant];
      if (
        node.contains(previous) &&
        child.previous &&
        !node.contains(child.previous)
      ) {
        entry.previous = child.previous;
      }
      registry.entries.splice(descendant, 0, entry);
    } else registry.entries.push(entry);
    if (registry.entries.at(-1) === entry) focusInside(entry);

    return () => {
      const wasTop = registry.entries.at(-1) === entry;
      const index = registry.entries.indexOf(entry);
      if (index !== -1) registry.entries.splice(index, 1);
      if (lockScroll && !registry.entries.some((item) => item.lockScroll)) {
        if (doc.body.style.overflow === "hidden")
          doc.body.style.overflow = registry.priorOverflow ?? "";
        registry.priorOverflow = null;
      }

      if (wasTop) {
        const next = registry.entries.at(-1);
        if (next) {
          focusInside(next, entry.previous);
        } else if (
          entry.previous?.isConnected &&
          typeof entry.previous.focus === "function"
        ) {
          entry.previous.focus({ preventScroll: true });
        }
      }
      if (!registry.entries.length) registry.detach();
    };
  }, [open, lockScroll]);
  return ref;
}
