'use client';

import React, { useRef, type CSSProperties } from 'react';
import { Check, KeyRound, MousePointerClick, ShieldCheck, X } from 'lucide-react';
import { SUPPORTED_SITES } from './landing-data';
import { entering, useScrub, writeS } from './motion';

const at = (start: number, extra: Record<string, string | number> = {}) => ({ '--at': start, ...extra }) as CSSProperties;

/** Every supported site as a small form that fills as the wall scrolls into view. */
export function SiteWall() {
  const ref = useRef<HTMLUListElement>(null);
  useScrub(ref, entering, writeS);
  const tiles = [...SUPPORTED_SITES, 'Any other form'];
  return (
    <section className="lp-section" id="sites">
      <div className="lp-wrap">
        <div className="lp-head">
          <h2 className="lp-h2 lp-display">Type it once. Every form knows it.</h2>
          <p className="lp-sub">Works on 1,000+ company career pages. On a site it doesn’t know, it still tries and shows you what is left.</p>
        </div>
        <ul className="lp-wall" ref={ref}>
          {tiles.map((s, i) => {
            const start = 0.08 + ((i * 7) % tiles.length) * 0.03;
            const other = i === tiles.length - 1;
            return (
              <li key={s} className={`lp-tile k${other ? ' is-you' : ''}`} style={at(start)}>
                <span>{s}</span>
                <i className="k k-w" style={at(start, { '--w': `${62 + ((i * 13) % 34)}%` })} />
                <i className="k k-w" style={at(start + 0.04, { '--w': other ? '0%' : `${40 + ((i * 19) % 50)}%` })} />
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

const PROMISES = [
  { icon: MousePointerClick, title: 'You press submit', body: 'Auto-submit is off until you turn it on.' },
  { icon: ShieldCheck, title: 'No job-site passwords', body: 'It works in the Chrome you are already signed in to.' },
  { icon: KeyRound, title: 'Your own AI key, if you like', body: 'Gemini, Groq, NVIDIA or OpenAI-compatible. Stored encrypted.' },
];

/** The claim check: each part of a draft is traced to the resume, and the part with no source is removed. */
export function Proof() {
  const ref = useRef<HTMLDivElement>(null);
  useScrub(ref, entering, writeS);
  return (
    <section className="lp-section" id="proof">
      <div className="lp-wrap">
        <div className="lp-head">
          <h2 className="lp-h2 lp-display">If it isn’t in your resume, it doesn’t get sent.</h2>
          <p className="lp-sub">Every draft is checked line by line against what you uploaded.</p>
        </div>
        <div className="lp-check" ref={ref}>
          <p className="lp-sr">
            Sample check: “rebuilt order sync” and “40% faster” are found in the resume and kept. “Led a team of 12” is not found and is removed.
          </p>
          <div className="lp-check-in" aria-hidden>
            <div className="lp-check-col">
              <small>AI draft</small>
              <p className="k is-ok" style={at(0.3)}>
                I rebuilt order sync at Orbit
              </p>
              <p className="k is-ok" style={at(0.46)}>
                and made it 40% faster
              </p>
              <p className="k is-no" style={at(0.62)}>
                while leading a team of 12.
              </p>
            </div>
            <div className="lp-check-mid">
              {[0.3, 0.46, 0.62].map((s, i) => (
                <span key={s} className={`k ${i === 2 ? 'is-no' : 'is-ok'}`} style={at(s)}>
                  <b>{i === 2 ? <X size={16} strokeWidth={3} /> : <Check size={16} strokeWidth={3} />}</b>
                </span>
              ))}
            </div>
            <div className="lp-check-col">
              <small>Your resume</small>
              <p className="k is-ok" style={at(0.3)}>
                Built order-sync service, Orbit
              </p>
              <p className="k is-ok" style={at(0.46)}>
                Cut sync latency by 40%
              </p>
              <p className="k is-no" style={at(0.62)}>
                Not found, so removed
              </p>
            </div>
          </div>
        </div>
        <ul className="lp-promises">
          {PROMISES.map(({ icon: Icon, title, body }) => (
            <li key={title}>
              <Icon size={24} />
              <strong>{title}</strong>
              <span>{body}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
