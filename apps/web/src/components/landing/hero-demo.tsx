'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, FileText, MousePointer2, Pause, Play } from 'lucide-react';
import { prefersReducedMotion } from './motion';

interface DemoField {
  label: string;
  value: string;
  /** Which line of the profile card the value flies out of. */
  from: number;
  wide?: boolean;
  long?: boolean;
}

const PROFILE = [
  { label: 'Name', value: 'Arjun Rao' },
  { label: 'Email', value: 'hi@rao.example' },
  { label: 'Experience', value: '3 years, Orbit' },
  { label: 'Visa sponsorship', value: 'Not needed' },
  { label: 'Resume', value: 'arjun-rao.pdf' },
  { label: 'Best work', value: 'Order sync, 40% faster' },
];

const FIELDS: DemoField[] = [
  { label: 'Full name', value: 'Arjun Rao', from: 0 },
  { label: 'Email', value: 'hi@rao.example', from: 1 },
  { label: 'Years of experience', value: '3', from: 2 },
  { label: 'Need visa sponsorship?', value: 'No', from: 3 },
  { label: 'Resume', value: 'arjun-rao-northwind.pdf', from: 4, wide: true },
  {
    label: 'Why Northwind?',
    value: 'At Orbit I made order sync 40% faster with Node.js and PostgreSQL.',
    from: 5,
    wide: true,
    long: true,
  },
];

const LONG = FIELDS[FIELDS.length - 1].value;

type Phase = 'filling' | 'review' | 'press' | 'sent';

/**
 * The whole product in one picture: details leave your profile, land in the form, and the last click is yours.
 * Loops while on screen, can be paused, and renders finished with reduced motion.
 */
export function HeroDemo() {
  const root = useRef<HTMLElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [filled, setFilled] = useState(0);
  const [active, setActive] = useState(-1);
  const [typed, setTyped] = useState(0);
  const [phase, setPhase] = useState<Phase>('filling');
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setReduced(true);
      setFilled(FIELDS.length);
      setTyped(LONG.length);
      setPhase('review');
      return;
    }
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduced || !playing || !visible) return;
    let dead = false;
    let timer = 0;
    let flight: Animation | null = null;
    const layerEl = layer.current;
    const wait = (ms: number) => new Promise<void>((r) => (timer = window.setTimeout(r, ms)));

    const fly = async (i: number) => {
      const el = root.current;
      // On phones the profile is only a slim bar, so details leave from the bar itself.
      const line = el?.querySelector(`[data-src="${FIELDS[i].from}"]`)?.getBoundingClientRect();
      const src = line?.width ? line : el?.querySelector('.lp-id-head')?.getBoundingClientRect();
      const dst = el?.querySelector(`[data-dst="${i}"]`)?.getBoundingClientRect();
      if (!layerEl || !src || !dst?.width) return;
      const base = layerEl.getBoundingClientRect();
      const chip = document.createElement('span');
      chip.className = 'lp-fly';
      chip.textContent = PROFILE[FIELDS[i].from].value;
      layerEl.appendChild(chip);
      const x0 = src.left - base.left;
      const y0 = src.top - base.top;
      const x1 = dst.left - base.left;
      const y1 = dst.top - base.top;
      const lift = Math.min(70, 24 + Math.abs(x1 - x0) * 0.12);
      flight = chip.animate(
        [
          { transform: `translate(${x0}px, ${y0}px) scale(1)`, opacity: 0 },
          { transform: `translate(${x0}px, ${y0}px) scale(1.06)`, opacity: 1, offset: 0.14 },
          { transform: `translate(${(x0 + x1) / 2}px, ${(y0 + y1) / 2 - lift}px) scale(1.1)`, opacity: 1, offset: 0.55 },
          { transform: `translate(${x1}px, ${y1}px) scale(0.96)`, opacity: 1, offset: 0.94 },
          { transform: `translate(${x1}px, ${y1}px) scale(0.9)`, opacity: 0 },
        ],
        { duration: 950, easing: 'cubic-bezier(.45,.05,.25,1)' },
      );
      await flight.finished.catch(() => undefined);
      chip.remove();
    };

    const run = async () => {
      while (!dead) {
        setFilled(0);
        setTyped(0);
        setActive(-1);
        setPhase('filling');
        await wait(600);
        for (let i = 0; i < FIELDS.length && !dead; i++) {
          setActive(i);
          await fly(i);
          if (dead) return;
          setFilled(i + 1);
          if (FIELDS[i].long) {
            for (let c = 0; c <= LONG.length && !dead; c += 3) {
              setTyped(c);
              await wait(24);
            }
            setTyped(LONG.length);
          }
          await wait(120);
        }
        if (dead) return;
        setActive(-1);
        setPhase('review');
        await wait(1900);
        if (dead) return;
        setPhase('press');
        await wait(350);
        if (dead) return;
        setPhase('sent');
        await wait(3600);
      }
    };
    void run();
    return () => {
      dead = true;
      window.clearTimeout(timer);
      flight?.cancel();
      layerEl?.replaceChildren();
    };
  }, [playing, visible, reduced]);

  const pct = (filled / FIELDS.length) * 100;

  return (
    <figure className="lp-stage" ref={root}>
      <p className="lp-sr">
        Sample: name, email, experience, visa answer, a tailored resume and a written answer move from a saved profile into a job application form. The person then presses submit.
      </p>
      <div className="lp-stage-in" aria-hidden>
        <div className="lp-id">
          <div className="lp-id-head">
            <span className="lp-id-face">AR</span>
            <span>
              <strong>Your profile</strong>
              <small>Set up once</small>
            </span>
          </div>
          <ul>
            {PROFILE.map((p, i) => (
              <li key={p.label} className={active >= 0 && FIELDS[active].from === i ? 'is-lit' : ''}>
                <small>{p.label}</small>
                <span data-src={i}>{p.value}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="lp-win">
          <div className="lp-win-bar">
            <i />
            <i />
            <i />
            <span>jobs.northwind.example/apply</span>
          </div>
          <div className="lp-win-title">
            <strong>Backend Engineer, Northwind</strong>
            <small>Sample application</small>
          </div>
          <div className="lp-win-fields">
            {FIELDS.map((f, i) => {
              const on = filled > i;
              return (
                <div key={f.label} className={`lp-box${f.wide ? ' is-wide' : ''}${f.long ? ' is-long' : ''}${f.label === 'Resume' ? ' is-file' : ''}${on ? ' is-on' : ''}`}>
                  <small>{f.label}</small>
                  <div data-dst={i}>
                    {f.label === 'Resume' && on && <FileText size={14} />}
                    {on ? (f.long ? LONG.slice(0, typed) : f.value) : ' '}
                  </div>
                  {on && <Check className="lp-box-ok" size={14} strokeWidth={3} />}
                </div>
              );
            })}
          </div>
          <div className="lp-win-foot">
            <span className="lp-bar">
              <span style={{ transform: `scaleX(${pct / 100})` }} />
            </span>
            <span className={`lp-submit is-${phase}`}>
              {phase === 'sent' ? 'Submitted' : 'Submit'}
              {phase === 'sent' && <Check size={15} strokeWidth={3} />}
              <span className="lp-cursor">
                <MousePointer2 size={20} />
                <b>You</b>
              </span>
            </span>
          </div>
        </div>
      </div>
      <div className="lp-fly-layer" ref={layer} aria-hidden />
      <figcaption className="lp-stage-cap">
        <span className="lp-key is-empty">Empty</span>
        <span className="lp-key is-go">Filled by ApplyJobs</span>
        <span className="lp-key is-you">Your turn</span>
        {!reduced && (
          <button type="button" onClick={() => setPlaying((p) => !p)}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
            {playing ? 'Pause' : 'Play'}
          </button>
        )}
      </figcaption>
    </figure>
  );
}
