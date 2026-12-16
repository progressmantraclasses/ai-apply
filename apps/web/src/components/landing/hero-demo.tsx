'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

interface DemoField {
  label: string;
  value: string;
  source: string;
  tone?: 'go' | 'warn';
  long?: boolean;
  /** Spans the whole row; short fields sit two to a row on wider screens. */
  wide?: boolean;
}

const FIELDS: DemoField[] = [
  { label: 'Full name', value: 'Arjun Rao', source: 'Your profile' },
  { label: 'Email', value: 'arjun@example.com', source: 'Your profile' },
  { label: 'Years of experience', value: '3', source: 'Your profile' },
  { label: 'Will you need visa sponsorship?', value: 'No', source: 'Your screening answers' },
  { label: 'Resume', value: 'arjun-rao-northwind.pdf', source: 'Tailored for this job', tone: 'go', wide: true },
  {
    label: 'Why do you want to work at Northwind?',
    value:
      'Payments software is unforgiving: when a sync is late, a shop owner sees the wrong balance. At Orbit I rebuilt our order-sync service on Node.js and PostgreSQL and cut sync latency by 40%.',
    source: 'Written from your resume',
    long: true,
    wide: true,
  },
];

const TOTAL = FIELDS.length + 1; // + the verification check
const STEP_MS = 700;
const CHUNK_MS = 28;

/**
 * Sample application filling itself. It plays once on load (and on Replay), stops at a verification check the way the
 * real extension does, and shows where every value came from. With reduced motion it renders the final state.
 */
export function HeroDemo() {
  const [step, setStep] = useState(0); // number of fields completed
  const [typed, setTyped] = useState(0);
  const [reduced, setReduced] = useState(false);
  const timers = useRef<number[]>([]);

  const clear = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, []);

  const play = useCallback(() => {
    clear();
    setStep(0);
    setTyped(0);
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    let t = 500;
    FIELDS.forEach((f, i) => {
      if (f.long) {
        // The long answer types out in small chunks; the next step starts when it is done.
        const len = f.value.length;
        const chunks = Math.ceil(len / 3);
        for (let c = 1; c <= chunks; c++) at(t + c * CHUNK_MS, () => setTyped(Math.min(c * 3, len)));
        t += chunks * CHUNK_MS + 250;
      } else {
        t += STEP_MS;
      }
      at(t, () => setStep(i + 1));
    });
    // Then the verification check: the run stops here, like the real extension.
    at(t + 450, () => setStep(TOTAL));
  }, [clear]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    if (mq.matches) {
      setStep(TOTAL);
      setTyped(FIELDS.find((f) => f.long)?.value.length ?? 0);
      return;
    }
    play();
    return clear;
  }, [play, clear]);

  const filled = Math.min(step, FIELDS.length);
  const paused = step >= TOTAL;
  const pct = Math.round((Math.min(step, TOTAL) / TOTAL) * 100);

  return (
    <figure>
      <div className="lp-demo" role="img" aria-label="Sample job application being filled in by ApplyPilot, stopping at a verification check">
        <div className="lp-demo-bar">
          <span className="lp-dots" aria-hidden>
            <i />
            <i />
            <i />
          </span>
          <span className="lp-demo-url">jobs.northwind.example/apply/backend-engineer</span>
        </div>
        <div className="lp-demo-body" aria-hidden>
          <div className="lp-demo-title">Backend Engineer, Northwind</div>
          <div className="lp-demo-sub">Sample application</div>
          {FIELDS.map((f, i) => {
            const done = step > i;
            const typing = f.long && step === i && typed > 0;
            const shown = f.long ? (done ? f.value : f.value.slice(0, typed)) : done ? f.value : '';
            return (
              <div className={`lp-field${f.wide ? ' is-wide' : ''}`} key={f.label}>
                <div className="lp-field-label">{f.label}</div>
                <div className="lp-field-row">
                  <div className={`lp-field-value${f.long ? ' is-long' : ''}${shown ? '' : ' is-empty'}`}>
                    {shown || ' '}
                    {typing && !reduced && <span className="lp-caret" />}
                  </div>
                  {done && <span className={`lp-src${f.tone === 'go' ? ' is-go' : ''}`}>{f.source}</span>}
                </div>
              </div>
            );
          })}
          <div className="lp-field is-wide">
            <div className="lp-field-label">Verification</div>
            <div className="lp-field-row">
              <div className={`lp-field-value${paused ? '' : ' is-empty'}`}>{paused ? 'I’m not a robot' : ' '}</div>
              {paused && <span className="lp-src is-warn">Waiting for you</span>}
            </div>
          </div>
        </div>
        <div className="lp-demo-foot" aria-hidden>
          <span>{paused ? `${filled} of ${TOTAL} filled, waiting on you` : `${filled} of ${TOTAL} filled`}</span>
          <span className={`lp-progress${paused ? ' is-paused' : ''}`}>
            <span style={{ width: `${pct}%` }} />
          </span>
          <button type="button" className="lp-replay" onClick={play} disabled={reduced}>
            Replay
          </button>
        </div>
      </div>
      <figcaption className="lp-caption">Sample form with sample details. Every value shows where it came from.</figcaption>
    </figure>
  );
}
