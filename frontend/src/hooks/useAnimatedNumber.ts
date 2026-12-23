import { useEffect, useRef, useState } from 'react';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function useAnimatedNumber(target: number | null, durationMs = 220): number | null {
  const [display, setDisplay] = useState<number | null>(target);
  const displayRef = useRef<number | null>(target);

  useEffect(() => {
    const from = displayRef.current;

    if (
      target === null ||
      !Number.isFinite(target) ||
      from === null ||
      !Number.isFinite(from) ||
      durationMs <= 0 ||
      prefersReducedMotion()
    ) {
      displayRef.current = target;
      setDisplay(target);
      return;
    }

    if (from === target) {
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - (1 - t) ** 3;
      const next = t >= 1 ? target : from + (target - from) * eased;

      displayRef.current = next;
      setDisplay(next);

      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [target, durationMs]);

  if (target === null || !Number.isFinite(target) || prefersReducedMotion()) {
    return target;
  }

  if (display === null || !Number.isFinite(display)) {
    return target;
  }

  return display;
}
