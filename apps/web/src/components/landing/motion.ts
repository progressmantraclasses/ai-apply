'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Scroll engine for the landing page. One listener and one rAF loop drive every scrubbed section; values are eased so
 * a stepped mouse wheel still looks smooth. Sections style their final state by default, so without JavaScript or with
 * reduced motion everything is simply shown finished.
 */
const subs = new Set<() => boolean>();
let raf = 0;

function tick() {
  raf = 0;
  let more = false;
  subs.forEach((s) => {
    if (s()) more = true;
  });
  if (more) request();
}
function request() {
  if (!raf) raf = window.requestAnimationFrame(tick);
}

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 0 when the element's top reaches the viewport top, 1 when its bottom reaches the viewport bottom. */
export const pinned = (r: DOMRect, vh: number) => -r.top / Math.max(1, r.height - vh);

/** 0 as the element starts to show, 1 once its middle is a little below the middle of the screen. */
export const entering = (r: DOMRect, vh: number) => (vh * 0.92 - r.top) / (vh * 0.32 + r.height * 0.5);

/** `measure` and `onValue` must be stable references (module-level or memoised). */
export function useScrub(
  ref: RefObject<HTMLElement | null>,
  measure: (rect: DOMRect, vh: number) => number,
  onValue: (value: number, el: HTMLElement) => void,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    let current: number | null = null;
    const step = () => {
      const target = clamp01(measure(el.getBoundingClientRect(), window.innerHeight));
      if (current === target) return false;
      const next: number = current === null ? target : current + (target - current) * 0.16;
      const settled = Math.abs(target - next) < 0.0008;
      current = settled ? target : next;
      onValue(current, el);
      return !settled;
    };
    if (subs.size === 0) {
      window.addEventListener('scroll', request, { passive: true });
      window.addEventListener('resize', request);
    }
    subs.add(step);
    request();
    return () => {
      subs.delete(step);
      if (subs.size === 0) {
        window.removeEventListener('scroll', request);
        window.removeEventListener('resize', request);
      }
    };
  }, [ref, measure, onValue]);
}

/** Writes the scroll value to `--s`, which the `.k` classes in landing-motion.css read. */
export const writeS = (value: number, el: HTMLElement) => el.style.setProperty('--s', value.toFixed(4));

/** Arms every `[data-play]` child, then plays each one once when it scrolls into view. */
export function usePlayOnView(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root || prefersReducedMotion()) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-play]'));
    items.forEach((i) => (i.dataset.play = 'armed'));
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          (e.target as HTMLElement).dataset.play = 'live';
          io.unobserve(e.target);
        }),
      { rootMargin: '0px 0px -12% 0px', threshold: 0.35 },
    );
    items.forEach((i) => io.observe(i));
    return () => io.disconnect();
  }, [ref]);
}
