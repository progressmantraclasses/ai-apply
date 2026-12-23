'use client';

import React, { useEffect, useRef, type CSSProperties } from 'react';
import { FeatureArt } from './feature-art';
import { clamp01, pinned, prefersReducedMotion, useScrub } from './motion';
import { FEATURE_GROUPS } from './landing-data';

const ALL = FEATURE_GROUPS.flatMap((g, gi) => g.items.map((f) => ({ ...f, group: g.title, gi })));
const STARTS = FEATURE_GROUPS.map((_, gi) => ALL.findIndex((f) => f.gi === gi));
export const FEATURE_COUNT = ALL.length;

/** Screens too short for one feature each show a plain grid (same query as in landing-motion.css). */
const isGrid = () => window.matchMedia('(max-height: 480px)').matches;

function onReel(p: number, el: HTMLElement) {
  if (isGrid()) return;
  const x = p * ALL.length;
  const active = Math.min(ALL.length - 1, Math.floor(x));
  const shots = el.querySelectorAll<HTMLElement>('.lp-shot');
  if (el.dataset.active !== String(active)) {
    el.dataset.active = String(active);
    shots.forEach((s, i) => {
      s.dataset.state = i === active ? 'on' : i < active ? 'past' : 'next';
      // Turning a drawing off and on again is what restarts its slow-motion take.
      s.dataset.play = i === active ? 'live' : 'off';
    });
  }
  shots[active].style.setProperty('--s', clamp01(x - active).toFixed(4));
  el.querySelectorAll<HTMLElement>('.lp-rail a').forEach((a, g) => {
    const size = FEATURE_GROUPS[g].items.length;
    a.style.setProperty('--fill', clamp01((x - STARTS[g]) / size).toFixed(3));
    if (ALL[active].gi === g) a.setAttribute('aria-current', 'step');
    else a.removeAttribute('aria-current');
  });
}

/** Every feature gets the whole screen for a moment and plays once in slow motion. Scrolling is the only control. */
export function FeatureReel() {
  const ref = useRef<HTMLElement>(null);
  useScrub(ref, pinned, onReel);

  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || !isGrid()) return;
    const shots = Array.from(el.querySelectorAll<HTMLElement>('.lp-shot'));
    shots.forEach((s) => (s.dataset.play = 'armed'));
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          (e.target as HTMLElement).dataset.play = 'live';
          io.unobserve(e.target);
        }),
      { threshold: 0.35 },
    );
    shots.forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, []);

  return (
    <section className="lp-reel" id="features" ref={ref} aria-label="Features" style={{ '--shots': ALL.length } as CSSProperties}>
      {FEATURE_GROUPS.map((g, i) => (
        <span key={g.id} id={`f-${g.id}`} className="lp-reel-mark" style={{ '--i': STARTS[i] } as CSSProperties} />
      ))}
      <div className="lp-reel-pin">
        <div className="lp-wrap lp-reel-in">
          <h2 className="lp-sr">All {ALL.length} features</h2>
          <nav className="lp-rail" aria-label="Feature groups">
            {FEATURE_GROUPS.map((g) => (
              <a key={g.id} href={`#f-${g.id}`} style={{ flexGrow: g.items.length }}>
                {g.title}
              </a>
            ))}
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
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
