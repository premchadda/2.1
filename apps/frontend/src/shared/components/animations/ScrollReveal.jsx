import { useEffect, useRef, useState } from "react";

// Replaces framer-motion with a lightweight CSS transition so the (large)
// animation library is no longer pulled into the main frontend bundle.
function ScrollReveal({
  children,
  direction = "up",
  delay = 0,
  duration = 0.48,
  distance = 22,
  once = true,
  threshold = 0.08,
  className = "",
}) {
  const ref = useRef(null);
  const [isVisible, setIsVisible] = useState(() => {
    if (typeof window === "undefined") return true;
    if (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return true;
    }
    return typeof IntersectionObserver === "undefined";
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion || typeof IntersectionObserver === "undefined") {
      setIsVisible(true);
      return undefined;
    }

    const rect = el.getBoundingClientRect();
    let initRaf = 0;
    if (rect.top < window.innerHeight * 0.96 && rect.bottom > 0) {
      initRaf = requestAnimationFrame(() => setIsVisible(true));
      if (once) {
        return () => cancelAnimationFrame(initRaf);
      }
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          if (once) observer.unobserve(el);
        } else if (!once) {
          setIsVisible(false);
        }
      },
      { threshold, rootMargin: "0px 0px -28px 0px" },
    );

    observer.observe(el);
    return () => {
      cancelAnimationFrame(initRaf);
      observer.disconnect();
    };
  }, [once, threshold]);

  const offsetMap = {
    up: `translate3d(0, ${distance}px, 0) scale(0.985)`,
    down: `translate3d(0, -${distance}px, 0) scale(0.985)`,
    left: `translate3d(${distance}px, 0, 0) scale(0.985)`,
    right: `translate3d(-${distance}px, 0, 0) scale(0.985)`,
    none: "translate3d(0, 0, 0) scale(0.985)",
  };

  const easing = "cubic-bezier(0.22, 1, 0.36, 1)";
  const style = {
    opacity: isVisible ? 1 : 0,
    transform: isVisible
      ? "translate3d(0, 0, 0) scale(1)"
      : offsetMap[direction] || offsetMap.up,
    transition: `opacity ${duration}s ${easing} ${delay}s, transform ${duration}s ${easing} ${delay}s`,
    willChange: isVisible ? "auto" : "opacity, transform",
  };

  return (
    <div ref={ref} style={style} className={className}>
      {children}
    </div>
  );
}

export { ScrollReveal };
export default ScrollReveal;
