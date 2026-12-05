import { useEffect, useRef } from "react";

/**
 * HeroBackdrop - Animated constellation + drifting aurora backdrop for hero headers.
 * Uses GPU transforms and a ref-driven canvas so pointer interaction triggers zero React re-renders.
 */
function HeroBackdrop() {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const pointerRef = useRef({ x: -9999, y: -9999, active: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    const ctx =
      typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!ctx) return;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles = [];

    const createParticles = () => {
      const isNarrow = width < 640;
      const count = isNarrow ? 16 : 32;
      particles = Array.from({ length: count }, (_, i) => {
        const isTeal = i % 3 === 0;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.55,
          vy: (Math.random() - 0.5) * 0.45,
          radius: Math.random() * 1.8 + 1.2,
          color: isTeal ? "94, 234, 212" : "165, 180, 252",
          alpha: Math.random() * 0.4 + 0.35,
          pulsePhase: Math.random() * Math.PI * 2,
          hasHalo: i % 7 === 0,
        };
      });
    };

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width || container.offsetWidth || 0));
      height = Math.max(
        1,
        Math.round(rect.height || container.offsetHeight || 0),
      );
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (particles.length === 0 && width > 1) {
        createParticles();
      }
    };

    resize();
    if (particles.length === 0) createParticles();

    const handlePointerMove = (e) => {
      const rect = container.getBoundingClientRect();
      pointerRef.current = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        active: true,
      };
    };

    const handlePointerLeave = () => {
      pointerRef.current.active = false;
    };

    const pointerTarget = container.parentElement || container;
    window.addEventListener("resize", resize);
    pointerTarget.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });
    pointerTarget.addEventListener("pointerleave", handlePointerLeave);

    let tick = 0;
    const render = () => {
      tick += 0.025;
      ctx.clearRect(0, 0, width, height);

      const pointer = pointerRef.current;
      const linkDist = width < 640 ? 90 : 125;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;

        if (p.x < -10) p.x = width + 10;
        if (p.x > width + 10) p.x = -10;
        if (p.y < -10) p.y = height + 10;
        if (p.y > height + 10) p.y = -10;

        // Gentle pointer attraction/glow
        if (pointer.active) {
          const dx = pointer.x - p.x;
          const dy = pointer.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 8 && dist < 150) {
            p.x += (dx / dist) * 0.25;
            p.y += (dy / dist) * 0.25;
          }
        }

        const pulse = 0.5 + 0.5 * Math.sin(tick + p.pulsePhase);
        const alpha = p.alpha * (0.65 + 0.35 * pulse);

        if (p.hasHalo) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius * (3.2 + pulse * 1.4), 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${p.color}, ${alpha * 0.28})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${p.color}, ${alpha})`;
        ctx.fill();

        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j];
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const dist = Math.hypot(dx, dy);
          if (dist < linkDist) {
            const lineAlpha = (1 - dist / linkDist) * 0.2;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.strokeStyle = `rgba(199, 210, 254, ${lineAlpha})`;
            ctx.lineWidth = 0.85;
            ctx.stroke();
          }
        }

        if (pointer.active) {
          const pdx = p.x - pointer.x;
          const pdy = p.y - pointer.y;
          const pdist = Math.hypot(pdx, pdy);
          if (pdist < 140) {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(pointer.x, pointer.y);
            ctx.strokeStyle = `rgba(94, 234, 212, ${(1 - pdist / 140) * 0.25})`;
            ctx.lineWidth = 0.9;
            ctx.stroke();
          }
        }
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      pointerTarget.removeEventListener("pointermove", handlePointerMove);
      pointerTarget.removeEventListener("pointerleave", handlePointerLeave);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {/* Drifting aurora glows */}
      <div className="hero-aurora-one absolute -top-24 -right-12 w-72 h-72 sm:w-[420px] sm:h-[420px] rounded-full bg-indigo-400/25 blur-3xl motion-reduce:animate-none" />
      <div className="hero-aurora-two absolute -bottom-24 -left-16 w-64 h-64 sm:w-[360px] sm:h-[360px] rounded-full bg-teal-400/20 blur-3xl motion-reduce:animate-none" />

      {/* Subtle sweeping light beam */}
      <div className="hero-beam absolute inset-y-0 -left-1/3 w-1/2 bg-gradient-to-r from-transparent via-white/[0.06] to-transparent skew-x-[-20deg] motion-reduce:animate-none" />

      {/* Concentric slow-rotating geometric rings */}
      <div className="hidden sm:block absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
        <div className="w-[540px] h-[540px] rounded-full border border-dashed border-white/[0.07] animate-spin-slow motion-reduce:animate-none" />
      </div>
      <div className="hidden lg:block absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
        <div className="hero-ring-reverse w-[380px] h-[380px] rounded-full border border-dotted border-teal-300/[0.09] motion-reduce:animate-none" />
      </div>

      {/* Live constellation node canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

      <style>{`
        @keyframes heroAuroraOne {
          0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
          50% { transform: translate3d(-45px, 28px, 0) scale(1.12); }
        }
        @keyframes heroAuroraTwo {
          0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
          50% { transform: translate3d(48px, -24px, 0) scale(1.1); }
        }
        @keyframes heroBeamSweep {
          0% { transform: translateX(-100%) skewX(-20deg); opacity: 0; }
          20% { opacity: 1; }
          80% { opacity: 1; }
          100% { transform: translateX(340%) skewX(-20deg); opacity: 0; }
        }
        @keyframes heroRingReverse {
          from { transform: rotate(360deg); }
          to { transform: rotate(0deg); }
        }
        .hero-aurora-one { animation: heroAuroraOne 10s ease-in-out infinite; }
        .hero-aurora-two { animation: heroAuroraTwo 12s ease-in-out infinite; }
        .hero-beam { animation: heroBeamSweep 8s ease-in-out infinite; }
        .hero-ring-reverse { animation: heroRingReverse 42s linear infinite; }
      `}</style>
    </div>
  );
}

export default HeroBackdrop;
