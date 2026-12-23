'use client';

import React, { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { clamp01, prefersReducedMotion, useScrub } from './motion';

/** Height of the sticky page header; same number as in .lp-slow-pin. */
const HEADER = 64;
/** How much scrolling one pixel of movement costs. */
const DRAG = 1.8;

const progress = (r: DOMRect, vh: number) => (HEADER - r.top) / Math.max(1, r.height - (vh - HEADER));
const isStatic = () => prefersReducedMotion() || window.matchMedia('(max-height: 480px)').matches;

interface Leg {
  at: number;
  len: number;
  from: number;
  to: number;
}

/**
 * Same content, slower scroll. The block is pinned under the header and its content moves by less than the page is
 * scrolled, resting whenever a `[data-stop]` element is in the middle. Scrolling itself stays native.
 * `hold` is the length of each rest in screens. An element with `data-anchor="x"` can be linked to as #x.
 */
export function SlowScroll({ children, hold, anchors = [] }: { children: ReactNode; hold: number; anchors?: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const state = useRef({ p: 0, total: 0, legs: [] as Leg[] });

  const apply = useCallback((p: number, el: HTMLElement) => {
    const s = state.current;
    s.p = p;
    const inner = el.querySelector<HTMLElement>('.lp-slow-in');
    if (!inner || !s.legs.length) return;
    const x = p * s.total;
    const leg = s.legs.find((l) => x <= l.at + l.len) ?? s.legs[s.legs.length - 1];
    const t = leg.len ? clamp01((x - leg.at) / leg.len) : 1;
    const y = leg.from + (leg.to - leg.from) * t * t * (3 - 2 * t);
    inner.style.transform = `translate3d(0, ${-y.toFixed(2)}px, 0)`;
    // Sticky headings cannot stick inside moving content, so they are moved here instead.
    inner.querySelectorAll<HTMLElement>('[data-stick]').forEach((h) => {
      const room = (h.parentElement?.offsetHeight ?? 0) - h.offsetHeight - (h.offsetTop - (h.parentElement?.offsetTop ?? 0));
      const beside = h.offsetWidth < (h.parentElement?.offsetWidth ?? 0) * 0.6;
      const shift = beside ? Math.min(Math.max(0, y + 40 - h.offsetTop), Math.max(0, room)) : 0;
      h.style.transform = shift ? `translateY(${shift.toFixed(2)}px)` : '';
    });
  }, []);
  useScrub(ref, progress, apply);

  useEffect(() => {
    const el = ref.current;
    const pin = el?.querySelector<HTMLElement>('.lp-slow-pin');
    const inner = el?.querySelector<HTMLElement>('.lp-slow-in');
    if (!el || !pin || !inner) return;

    const layout = () => {
      const s = state.current;
      const base = inner.getBoundingClientRect().top;
      const topOf = (n: Element) => n.getBoundingClientRect().top - base;
      const marks = Array.from(el.querySelectorAll<HTMLElement>('.lp-slow-mark'));
      const target = (m: HTMLElement) => inner.querySelector(`[data-anchor="${m.id}"]`);

      if (isStatic()) {
        delete el.dataset.slow;
        el.style.height = '';
        inner.style.transform = '';
        s.legs = [];
        marks.forEach((m) => {
          const t = target(m);
          if (t) m.style.top = `${topOf(t)}px`;
        });
        return;
      }

      el.dataset.slow = '';
      const view = pin.clientHeight;
      const max = Math.max(0, inner.offsetHeight - view);
      const rows: Array<{ top: number; bottom: number }> = [];
      inner.querySelectorAll('[data-stop]').forEach((n) => {
        const top = topOf(n);
        const bottom = top + (n as HTMLElement).offsetHeight;
        const last = rows[rows.length - 1];
        if (last && Math.abs(last.top - top) < 4) last.bottom = Math.max(last.bottom, bottom);
        else rows.push({ top, bottom });
      });

      const legs: Leg[] = [];
      const rest: number[] = [];
      let at = 0;
      let y = 0;
      const add = (to: number, len: number) => {
        legs.push({ at, len, from: y, to });
        at += len;
        y = to;
      };
      rows.forEach((r) => {
        const to = Math.min(max, Math.max(y, (r.top + r.bottom - view) / 2));
        add(to, (to - y) * DRAG);
        rest.push(at);
        add(to, view * hold);
      });
      add(max, (max - y) * DRAG);
      s.legs = legs;
      s.total = at;
      el.style.height = `${Math.round(view + at)}px`;
      marks.forEach((m) => {
        const t = target(m);
        const row = t ? rows.findIndex((r) => r.top >= topOf(t) - 4) : -1;
        if (row >= 0) m.style.top = `${Math.round(rest[row] + view * hold * 0.3)}px`;
      });
      apply(s.p, el);
    };

    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(inner);
    ro.observe(pin);
    window.addEventListener('resize', layout);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', layout);
    };
  }, [apply, hold]);

  return (
    <div className="lp-slow" ref={ref}>
      {anchors.map((id) => (
        <span key={id} id={id} className="lp-slow-mark" />
      ))}
      <div className="lp-slow-pin">
        <div className="lp-slow-in">{children}</div>
      </div>
    </div>
  );
}
