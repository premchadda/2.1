import { useEffect, useRef } from "react";

const INTERACTIVE_SELECTOR =
  'a, button, [role="button"], input[type="submit"], [data-cursor="interactive"]';
const CARD_SELECTOR = '[data-cursor="card"], .cursor-card, .card-hover-lift';

/**
 * Global scroll-progress bar + subtle desktop fine-pointer ambient cursor spotlight.
 * Manipulates transform styles directly inside rAF so moving or scrolling causes zero React re-renders.
 */
export function CursorAndScrollEffects({ showLeftSidebarOffset = false }) {
  const progressRef = useRef(null);
  const auraRef = useRef(null);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let scrollRaf = 0;

    const updateScrollProgress = () => {
      scrollRaf = 0;
      const bar = progressRef.current;
      if (!bar) return;

      const scrollTop =
        window.scrollY || document.documentElement.scrollTop || 0;
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const ratio =
        maxScroll > 0 ? Math.min(1, Math.max(0, scrollTop / maxScroll)) : 0;

      bar.style.transform = `scaleX(${ratio})`;
      bar.style.opacity = scrollTop > 10 && maxScroll > 40 ? "1" : "0";
    };

    const onScrollOrResize = () => {
      if (!scrollRaf) {
        scrollRaf = requestAnimationFrame(updateScrollProgress);
      }
    };

    updateScrollProgress();
    window.addEventListener("scroll", onScrollOrResize, { passive: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });

    const finePointer =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;

    if (reducedMotion || !finePointer) {
      return () => {
        if (scrollRaf) cancelAnimationFrame(scrollRaf);
        window.removeEventListener("scroll", onScrollOrResize);
        window.removeEventListener("resize", onScrollOrResize);
      };
    }

    let targetX = window.innerWidth * 0.5;
    let targetY = window.innerHeight * 0.35;
    let auraX = targetX;
    let auraY = targetY;
    let isVisible = false;
    let cursorMode = "default";
    let cursorRaf = 0;

    const applyVisibility = (visible) => {
      isVisible = visible;
      if (auraRef.current) {
        auraRef.current.style.opacity = visible ? "1" : "0";
      }
    };

    const syncAuraTone = (mode) => {
      const aura = auraRef.current;
      if (!aura) return;
      if (mode === "interactive") {
        aura.style.background =
          "radial-gradient(circle, rgba(99,102,241,0.11) 0%, rgba(56,189,248,0.05) 42%, transparent 72%)";
      } else if (mode === "card") {
        aura.style.background =
          "radial-gradient(circle, rgba(20,184,166,0.09) 0%, rgba(99,102,241,0.05) 44%, transparent 72%)";
      } else {
        aura.style.background =
          "radial-gradient(circle, rgba(99,102,241,0.085) 0%, rgba(20,184,166,0.04) 44%, transparent 72%)";
      }
    };

    const tick = () => {
      cursorRaf = 0;
      auraX += (targetX - auraX) * 0.16;
      auraY += (targetY - auraY) * 0.16;

      if (auraRef.current) {
        auraRef.current.style.transform = `translate3d(${auraX - 170}px, ${auraY - 170}px, 0)`;
      }

      const movedEnough =
        Math.abs(targetX - auraX) > 0.2 || Math.abs(targetY - auraY) > 0.2;

      if (movedEnough && isVisible) {
        cursorRaf = requestAnimationFrame(tick);
      }
    };

    const scheduleTick = () => {
      if (!cursorRaf) {
        cursorRaf = requestAnimationFrame(tick);
      }
    };

    const onPointerMove = (e) => {
      if (e.pointerType && e.pointerType !== "mouse") return;
      targetX = e.clientX;
      targetY = e.clientY;
      if (!isVisible) {
        auraX = targetX;
        auraY = targetY;
        applyVisibility(true);
      }
      const el = e.target instanceof Element ? e.target : null;
      const nextMode = el?.closest(INTERACTIVE_SELECTOR)
        ? "interactive"
        : el?.closest(CARD_SELECTOR)
          ? "card"
          : "default";

      if (nextMode !== cursorMode) {
        cursorMode = nextMode;
        syncAuraTone(nextMode);
      }
      scheduleTick();
    };

    const onPointerLeave = () => {
      applyVisibility(false);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("mouseleave", onPointerLeave);
    window.addEventListener("blur", onPointerLeave);

    return () => {
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      if (cursorRaf) cancelAnimationFrame(cursorRaf);
      window.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("mouseleave", onPointerLeave);
      window.removeEventListener("blur", onPointerLeave);
    };
  }, []);

  return (
    <>
      {/* Top scroll progress indicator */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed top-0 right-0 z-50 h-[2.5px] overflow-hidden ${
          showLeftSidebarOffset ? "left-0 lg:left-[260px]" : "left-0"
        }`}
      >
        <div
          ref={progressRef}
          className="h-full w-full origin-left bg-gradient-to-r from-indigo-500 via-sky-500 to-teal-500 shadow-[0_0_8px_rgba(99,102,241,0.45)] transition-opacity duration-200"
          style={{ transform: "scaleX(0)", opacity: 0 }}
        />
      </div>

      {/* Desktop soft pointer spotlight illuminating dot canvas & cards */}
      <div
        ref={auraRef}
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 z-20 hidden lg:block h-[340px] w-[340px] rounded-full transition-opacity duration-300"
        style={{
          opacity: 0,
          background:
            "radial-gradient(circle, rgba(99,102,241,0.085) 0%, rgba(20,184,166,0.04) 44%, transparent 72%)",
        }}
      />
    </>
  );
}

export default CursorAndScrollEffects;
