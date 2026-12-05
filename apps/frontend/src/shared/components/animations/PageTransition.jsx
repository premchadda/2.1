import { useLocation } from "react-router-dom";
import { useEffect, useState } from "react";

// Replaces framer-motion with a CSS transition so the (large) animation
// library is no longer pulled into the main frontend bundle.
//
// NOTE: This component intentionally does NOT remount its children on every
// location change. An earlier version set `key={location.pathname}`, which
// forced a full DOM rebuild (and a visible blank/fatal-flash) whenever the
// route changed while the surrounding layout was already animating — most
// noticeably on the login -> dashboard transition when the sidebar appears.
// Keeping a stable element lets React reconcile normally and avoids that
// double-motion/flash. We only animate the translateY entrance.
function PageTransition({ children, className = "" }) {
  const location = useLocation();
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [mounted, setMounted] = useState(reducedMotion);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      setMounted(true);
      return undefined;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setReducedMotion(mq.matches);
    syncMotion();
    if (mq.matches) {
      setMounted(true);
      return undefined;
    }

    setMounted(false);
    let innerId = 0;
    const outerId = requestAnimationFrame(() => {
      innerId = requestAnimationFrame(() => setMounted(true));
    });
    return () => {
      cancelAnimationFrame(outerId);
      cancelAnimationFrame(innerId);
    };
  }, [location.pathname]);

  const style = reducedMotion
    ? { opacity: 1, transform: "none" }
    : {
        opacity: mounted ? 1 : 0.72,
        transform: mounted
          ? "translate3d(0, 0, 0) scale(1)"
          : "translate3d(0, 14px, 0) scale(0.996)",
        transition: mounted
          ? "opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1), transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)"
          : "none",
        willChange: mounted ? "auto" : "opacity, transform",
      };

  // Stable wrapper (no key) so route changes during layout shifts (e.g. the
  // sidebar margin push on login) don't force a destructive remount.
  return (
    <div style={style} className={className}>
      {children}
    </div>
  );
}

export { PageTransition };
export default PageTransition;
