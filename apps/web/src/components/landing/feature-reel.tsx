'use client';

import React, { useCallback, useEffect, useRef, type CSSProperties } from 'react';
import { FeatureArt } from './feature-art';
import { pinned, playOnView, prefersReducedMotion, useScrub } from './motion';
import { FEATURE_GROUPS } from './landing-data';

const ALL = FEATURE_GROUPS.flatMap((g, gi) => g.items.map((f) => ({ ...f, gi })));
const STARTS = FEATURE_GROUPS.map((_, gi) => ALL.findIndex((f) => f.gi === gi));
export const FEATURE_COUNT = ALL.length;

/** Shortest time a feature stays on screen, so a fast flick still shows them one by one. */
const HOLD_MS = 850;
/** Further behind than this (a rail link, a dragged scrollbar) and we go straight to the target. */
const MAX_QUEUE = 4;

/** Screens too short for one feature each show a plain grid (same query as in landing-motion.css). */
const isGrid = () => window.matchMedia('(max-height: 480px)').matches;

function show(el: HTMLElement, active: number) {
  el.querySelectorAll<HTMLElement>('.lp-shot').forEach((s, i) => {
    s.dataset.state = i === active ? 'on' : i < active ? 'past' : 'next';
    // Without the attribute a drawing rests in its finished state; adding it again replays it.
    if (i === active) s.dataset.play = 'live';
    else delete s.dataset.play;
  });
  el.querySelectorAll<HTMLElement>('.lp-reel-rail a[data-group]').forEach((a, g) => {
    const done = (active + 1 - STARTS[g]) / FEATURE_GROUPS[g].items.length;
    a.style.setProperty('--fill', String(Math.min(1, Math.max(0, done))));
    if (ALL[active].gi === g) a.setAttribute('aria-current', 'step');
    else a.removeAttribute('aria-current');
  });
}

/** The page holds still while each feature takes the screen, plays in slow motion, stops, and hands over to the next. */
export function FeatureReel() {
  const ref = useRef<HTMLElement>(null);
  const reel = useRef({ shown: -1, target: 0, timer: 0, jumping: false, jumpEnd: 0 });

  const onReel = useCallback((p: number, el: HTMLElement) => {
    if (isGrid()) return;
    const r = reel.current;
    r.target = Math.min(ALL.length - 1, Math.floor(p * ALL.length));
    const go = (to: number) => {
      r.shown = to;
      show(el, to);
      window.clearTimeout(r.timer);
      r.timer = window.setTimeout(() => {
        r.timer = 0;
        advance();
      }, HOLD_MS);
    };
    const advance = () => {
      const gap = r.target - r.shown;
      if (gap) go(r.shown + Math.sign(gap));
    };
    const gap = r.target - r.shown;
    if (Math.abs(gap) > MAX_QUEUE) r.jumping = true;
    if (r.jumping) {
      // Stay in step with the scroll until it comes to rest.
      window.clearTimeout(r.jumpEnd);
      r.jumpEnd = window.setTimeout(() => (r.jumping = false), 200);
    }
    if (!gap) return;
    if (r.shown < 0 || p <= 0 || p >= 1 || r.jumping) go(r.target);
    else if (!r.timer) advance();
  }, []);
  useScrub(ref, pinned, onReel);

  useEffect(() => {
    const r = reel.current;
    const el = ref.current;
    const stop = el && isGrid() && !prefersReducedMotion() ? playOnView(Array.from(el.querySelectorAll<HTMLElement>('.lp-shot'))) : undefined;
    return () => {
      stop?.();
      window.clearTimeout(r.timer);
      window.clearTimeout(r.jumpEnd);
      r.timer = 0;
    };
  }, []);

  return (
    <section className="lp-reel" ref={ref} aria-label="Every feature" style={{ '--shots': ALL.length } as CSSProperties}>
      {FEATURE_GROUPS.map((g, i) => (
        <span key={g.id} id={`f-${g.id}`} className="lp-reel-mark" style={{ '--i': STARTS[i] } as CSSProperties} />
      ))}
      <div className="lp-reel-pin">
        <div className="lp-wrap lp-reel-in">
          <nav className="lp-reel-rail" aria-label="Feature groups">
            {FEATURE_GROUPS.map((g) => (
              <a key={g.id} href={`#f-${g.id}`} data-group="" style={{ flexGrow: g.items.length }}>
                {g.title}
              </a>
            ))}
            <a href="#after-features" className="lp-reel-skip">
              Skip
            </a>
          </nav>
          <div className="lp-shots">
            {ALL.map((f, i) => (
              <article key={f.id} className="lp-shot" data-state={i === 0 ? 'on' : 'next'}>
                <div className="lp-shot-art">
                  <FeatureArt id={f.id} />
                </div>
                <div className="lp-shot-copy">
                  <h3 className="lp-display">{f.title}</h3>
                  <p>{f.body}</p>
                  <small>
                    {i + 1} of {ALL.length}
                  </small>
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
