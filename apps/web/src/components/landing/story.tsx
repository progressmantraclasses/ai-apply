'use client';

import React, { useRef, type CSSProperties, type ReactNode } from 'react';
import { Check, Hand, Mail, Send, X } from 'lucide-react';
import { clamp01, entering, pinned, useScrub, writeS } from './motion';

/** Start point of an element inside its scene (0 to 1), plus any other custom properties it needs. */
const at = (start: number, extra: Record<string, string | number> = {}) => ({ '--at': start, ...extra }) as CSSProperties;

function Ring({ value, start, size = 44 }: { value: number; start: number; size?: number }) {
  return (
    <span className="lp-ring k" style={at(start, { '--v': value, '--b': value, width: `${size}px`, height: `${size}px` })}>
      <svg viewBox="0 0 40 40">
        <circle cx="20" cy="20" r="17" />
        <circle cx="20" cy="20" r="17" pathLength={100} className="v" />
      </svg>
      <b className="lp-num" />
    </span>
  );
}

const JOBS = [
  { role: 'Data Analyst', co: 'Fernhill', score: 41, to: 3 },
  { role: 'Backend Engineer', co: 'Northwind', score: 86, to: -1, best: true },
  { role: 'Full-stack Intern', co: 'Kite Labs', score: 63, to: -1 },
  { role: 'DevOps Engineer', co: 'Halden', score: 58, to: -1 },
];

const WEIGHTS = [
  { name: 'Skills', max: 35, got: 31 },
  { name: 'Role', max: 20, got: 18 },
  { name: 'Experience', max: 15, got: 13 },
  { name: 'Location', max: 12, got: 12 },
  { name: 'Other', max: 18, got: 12 },
];

function FindArt() {
  return (
    <div className="lp-art">
      <div className="lp-srcs">
        {['Company pages', 'Y Combinator', 'Wellfound', 'a16z', 'Peak XV', 'Any job link'].map((s, i) => (
          <span key={s} className="k k-in" style={at(i * 0.03)}>
            {s}
          </span>
        ))}
      </div>
      <div className="lp-jobs">
        {JOBS.map((j, i) => (
          <div key={j.co} className={`lp-job k${j.best ? ' is-best' : ''}`} style={at(0.5, { '--to': j.to, '--sp': 5 })}>
            <span>
              <strong>{j.role}</strong>
              <small>{j.co}</small>
            </span>
            <Ring value={j.score} start={0.18 + i * 0.05} />
          </div>
        ))}
      </div>
      <div className="lp-weights k k-in" style={at(0.7)}>
        {WEIGHTS.map((w, i) => (
          <div key={w.name} style={{ flexGrow: w.max }}>
            <span className="lp-meter">
              <i className="k k-w" style={at(0.74 + i * 0.04, { '--max': w.got / w.max })} />
            </span>
            <small>{w.name}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

function TailorArt() {
  return (
    <div className="lp-art lp-tailor">
      <div className="lp-paper">
        <span className="lp-scan k" style={at(0.05, { '--sp': 1.7 })} />
        <strong>Arjun Rao</strong>
        <small>Backend Engineer, Orbit</small>
        <p className="lp-old k" style={at(0.22)}>
          Worked on the order system.
        </p>
        <p className="lp-new k k-clip" style={at(0.34, { '--sp': 4 })}>
          Built the order-sync service in Node.js and PostgreSQL, cutting latency by 40%.
        </p>
        <i className="lp-ln" style={{ width: '92%' }} />
        <i className="lp-ln" style={{ width: '78%' }} />
        <i className="lp-ln" style={{ width: '85%' }} />
      </div>
      <div className="lp-side">
        <div className="lp-gauge k" style={at(0.5, { '--a': 61, '--b': 74, '--sp': 4 })}>
          <svg viewBox="0 0 120 68">
            <path d="M10 62a50 50 0 0 1 100 0" />
            <path d="M10 62a50 50 0 0 1 100 0" pathLength={100} className="v" />
          </svg>
          <b className="lp-num" />
          <small>ATS estimate, was 61</small>
        </div>
        <div className="lp-words">
          {['Node.js', 'PostgreSQL', 'Docker'].map((w, i) => (
            <span key={w} className="k k-in is-go" style={at(0.56 + i * 0.05)}>
              <Check size={13} strokeWidth={3} />
              {w}
            </span>
          ))}
          <span className="k k-in is-you" style={at(0.74)}>
            <X size={13} strokeWidth={3} />
            Kubernetes, left out
          </span>
        </div>
      </div>
    </div>
  );
}

const QUEUE = [
  { co: 'Northwind', site: 'Greenhouse', start: 0.05 },
  { co: 'Kite Labs', site: 'Workday', start: 0.22 },
  { co: 'Halden', site: 'Naukri', start: 0.38 },
  { co: 'Fernhill', site: 'Lever', start: 0.54, stop: true },
];

function FillArt() {
  return (
    <div className="lp-art">
      <div className="lp-queue">
        {QUEUE.map((q) => (
          <div key={q.co} className="lp-q">
            <span>
              <strong>{q.co}</strong>
              <small>{q.site}</small>
            </span>
            <span className="lp-meter">
              <i className={`k k-w${q.stop ? ' is-you' : ''}`} style={at(q.start, { '--sp': 5, '--max': q.stop ? 0.8 : 1 })} />
            </span>
            <span className={`lp-q-end k k-pop${q.stop ? ' is-you' : ' is-go'}`} style={at(q.start + 0.2, { '--sp': 12 })}>
              {q.stop ? <Hand size={15} /> : <Check size={15} strokeWidth={3} />}
              {q.stop ? 'Captcha: your turn' : 'Ready to review'}
            </span>
          </div>
        ))}
      </div>
      <div className="lp-qa">
        <div className="k k-in" style={at(0.62)}>
          <small>Notice period?</small>
          <strong>30 days</strong>
          <em>Your saved answer</em>
        </div>
        <div className="k k-in" style={at(0.72)}>
          <small>Why this company?</small>
          <strong>At Orbit I rebuilt order sync…</strong>
          <em>From your resume</em>
        </div>
      </div>
    </div>
  );
}

function ReachArt() {
  return (
    <div className="lp-art">
      <div className="lp-finder">
        <div className="lp-search">
          <Mail size={16} />
          <span className="k k-clip" style={at(0.02, { '--sp': 6 })}>
            northwind.example
          </span>
        </div>
        {[
          { mail: 'priya@northwind.example', ok: true },
          { mail: 'old.hr@northwind.example', ok: false },
        ].map((m, i) => (
          <div key={m.mail} className="lp-mail k k-in" style={at(0.2 + i * 0.08)}>
            <span>{m.mail}</span>
            <b className={`k k-pop ${m.ok ? 'is-go' : 'is-off'}`} style={at(0.34 + i * 0.08)}>
              {m.ok ? <Check size={13} strokeWidth={3} /> : <X size={13} strokeWidth={3} />}
              {m.ok ? 'Can get mail' : 'No inbox'}
            </b>
          </div>
        ))}
      </div>
      <div className="lp-letter k" style={at(0.84, { '--sp': 7 })}>
        <p>Hi Priya,</p>
        <p className="lp-old k" style={at(0.5)}>
          I think I could be a good fit.
        </p>
        <p className="lp-new k k-clip" style={at(0.58, { '--sp': 5 })}>
          At Orbit I made order sync 40% faster.
        </p>
        <p>Open to a short call this week?</p>
        <span className="lp-sendit">
          <span>
            <Send size={15} />
            <Check size={15} strokeWidth={3} />
          </span>
          Send from your Gmail
        </span>
      </div>
    </div>
  );
}

function TrackArt() {
  return (
    <div className="lp-art">
      <div className="lp-board">
        {['Applied', 'Interview', 'Offer'].map((c) => (
          <div key={c} className="lp-col">
            <small>{c}</small>
          </div>
        ))}
        <div className="lp-card is-hero k" style={at(0.12, { '--sp': 5, '--at2': 0.5 })}>
          <strong>Northwind</strong>
          <small>Backend</small>
        </div>
        <div className="lp-card k" style={at(0.3, { '--row': 1, '--sp': 5, '--at2': 9 })}>
          <strong>Kite Labs</strong>
          <small>Full-stack</small>
        </div>
        <div className="lp-card k" style={at(9, { '--row': 2, '--at2': 9 })}>
          <strong>Halden</strong>
          <small>DevOps</small>
        </div>
      </div>
      <div className="lp-line">
        <i className="k k-w" style={at(0.08, { '--sp': 1.5 })} />
        {['Applied', 'Followed up', 'Interview', 'Offer'].map((t, i) => (
          <span key={t} className="k" style={at(0.06 + i * 0.18, { '--sp': 14 })}>
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}

const SCENES: Array<{ id: string; tab: string; title: string; body: string; alt: string; art: ReactNode }> = [
  {
    id: 'find',
    tab: 'Find',
    title: 'Best jobs rise to the top.',
    body: 'Startup boards, company pages and pasted links in one list, scored against your resume.',
    alt: 'Four sample jobs are scored and the 86% match moves to the top. The score is split into skills, role, experience, location and other factors.',
    art: <FindArt />,
  },
  {
    id: 'tailor',
    tab: 'Tailor',
    title: 'Your resume, reshaped for each job.',
    body: 'It uses the job’s keywords only where they are true. What you don’t have stays out.',
    alt: 'A weak resume line is replaced by a stronger one. The sample ATS estimate goes from 61 to 74, and Kubernetes is left out because it is not in the resume.',
    art: <TailorArt />,
  },
  {
    id: 'fill',
    tab: 'Fill',
    title: 'Forms fill themselves in your Chrome.',
    body: 'Queue many jobs. It stops when a captcha or the final check needs you.',
    alt: 'Four queued sample applications fill one after another. Three are ready to review and one waits at a captcha.',
    art: <FillArt />,
  },
  {
    id: 'reach',
    tab: 'Reach',
    title: 'Write to the person who is hiring.',
    body: 'Find their email, check that it works, and send a message in your own voice.',
    alt: 'A sample company domain gives two addresses, one that works and one with no inbox. A vague sentence in the email is replaced by a real result.',
    art: <ReachArt />,
  },
  {
    id: 'track',
    tab: 'Track',
    title: 'Always know what comes next.',
    body: 'Every application, answer and status in one place.',
    alt: 'A sample application card moves from Applied to Interview to Offer.',
    art: <TrackArt />,
  },
];

/** On short screens the scenes are stacked instead of pinned (same query as in landing-motion.css). */
const isStacked = () => window.matchMedia('(max-height: 600px), (max-width: 859px) and (max-height: 650px)').matches;

function onScene(value: number, el: HTMLElement) {
  if (isStacked()) writeS(value, el);
}

function Scene({ scene, first }: { scene: (typeof SCENES)[number]; first: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useScrub(ref, entering, onScene);
  return (
    <article className="lp-scene" data-state={first ? 'on' : 'next'} ref={ref}>
      <div className="lp-scene-copy">
        <h3 className="lp-display">{scene.title}</h3>
        <p>{scene.body}</p>
      </div>
      <div className="lp-scene-art">
        <p className="lp-sr">{scene.alt}</p>
        <div aria-hidden>{scene.art}</div>
      </div>
    </article>
  );
}

function onStory(p: number, el: HTMLElement) {
  if (isStacked()) return;
  const x = p * SCENES.length;
  const active = Math.min(SCENES.length - 1, Math.floor(x));
  el.style.setProperty('--p', p.toFixed(4));
  el.querySelectorAll<HTMLElement>('.lp-scene').forEach((scene, i) => {
    scene.dataset.state = i === active ? 'on' : i < active ? 'past' : 'next';
    // Each scene finishes at 80% of its scroll distance and then holds, so the result can be taken in.
    scene.style.setProperty('--s', clamp01((x - i) / 0.8).toFixed(4));
  });
  el.querySelectorAll<HTMLElement>('.lp-rail button').forEach((b, i) => {
    b.style.setProperty('--fill', clamp01(x - i).toFixed(3));
    if (i === active) b.setAttribute('aria-current', 'step');
    else b.removeAttribute('aria-current');
  });
}

/** One sample job followed through the product. Scrolling is the only control; the rail is a shortcut. */
export function Story() {
  const ref = useRef<HTMLElement>(null);
  useScrub(ref, pinned, onStory);

  const jump = (i: number) => {
    const el = ref.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const distance = el.offsetHeight - window.innerHeight;
    window.scrollTo({ top: top + (distance * (i + 0.7)) / SCENES.length, behavior: 'smooth' });
  };

  return (
    <section className="lp-story" id="how" ref={ref} aria-label="How it works" style={{ '--scenes': SCENES.length } as CSSProperties}>
      <div className="lp-story-pin">
        <div className="lp-wrap lp-story-in">
          <h2 className="lp-sr">Follow one job from search to offer</h2>
          <div className="lp-rail" role="group" aria-label="Steps">
            {SCENES.map((s, i) => (
              <button key={s.id} type="button" onClick={() => jump(i)}>
                {s.tab}
              </button>
            ))}
          </div>
          <div className="lp-scenes">
            {SCENES.map((s, i) => (
              <Scene key={s.id} scene={s} first={i === 0} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
