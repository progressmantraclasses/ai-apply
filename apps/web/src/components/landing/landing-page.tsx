'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { FREE_DAILY_EMAIL_CHECK_LIMIT, FREE_DAILY_TAILOR_LIMIT } from '@applypilot/config';
import { BrandMark } from '@/components/brand-logo';
import { useTheme } from '@/components/providers';
import { HeroDemo } from './hero-demo';
import { InteractiveFeaturesCard } from './interactive-features-card';
import { PricingShowcase } from './pricing-section';
import { WaitlistPricingAndForm } from './waitlist-card';
import {
  FACTS,
  FAQ,
  FEATURE_GROUPS,
  FEATURE_INDEX_LABELS,
  PRINCIPLES,
  RECRUITER_POINTS,
  STEPS,
  SUPPORTED_SITES,
} from './landing-data';
import './landing.css';

const TOTAL_FEATURES = FEATURE_GROUPS.reduce((n, g) => n + g.items.length, 0);

const NAV = [
  { href: '#main-features', label: 'Features' },
  { href: '#how', label: 'How it works' },
  { href: '#pricing', label: 'Pricing' },
  { href: '#feedback', label: 'Feedback' },
  { href: '#faq', label: 'FAQ' },
];

function Header() {
  const { theme, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <header className="lp-header">
      <div className="lp-wrap lp-header-in">
        <Link href="/" className="lp-brand lp-display" aria-label="ApplyJobs home">
          <BrandMark size={30} />
          ApplyJobs
        </Link>
        <nav className="lp-nav" aria-label="Sections">
          {NAV.map((n) => (
            <a key={n.href} href={n.href}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="lp-actions">
          <button type="button" className="lp-icon-btn" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <a href="#feedback" className="lp-btn lp-btn-ghost lp-btn-sm lp-hide-sm">
            Feedback
          </a>
          <Link href="/login" className="lp-btn lp-btn-ghost lp-btn-sm lp-hide-sm">
            Sign in
          </Link>
          <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-sm">
            Start free
          </Link>
          <button type="button" className="lp-icon-btn lp-menu-btn" aria-expanded={open} aria-controls="lp-mobile-menu" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((o) => !o)}>
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
      {open && (
        <div className="lp-mobile-menu" id="lp-mobile-menu">
          <nav aria-label="Sections">
            {NAV.map((n) => (
              <a key={n.href} href={n.href} onClick={() => setOpen(false)}>
                {n.label}
              </a>
            ))}
            <a href="#feedback" className="lp-btn lp-btn-ghost lp-btn-block" onClick={() => setOpen(false)}>
              Feedback
            </a>
            <Link href="/login" className="lp-btn lp-btn-ghost lp-btn-block">
              Sign in
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}

function Hero() {
  return (
    <section className="lp-hero">
      <div className="lp-wrap lp-hero-grid">
        <div>
          <span className="lp-pill">
            <i aria-hidden /> Free auto apply &amp; free apply jobs in Chrome · Free to start.
          </span>
          <h1 className="lp-h1 lp-display">Stop retyping yourself into every application.</h1>
          <p className="lp-lead">
            ApplyJobs lets you find and apply to jobs faster: it discovers roles, tailors your resume to each one, and runs free auto apply across forms in your Chrome while keeping everything truthful.
          </p>
          <div className="lp-hero-pillars" aria-label="Main features and tags">
            <span>Free auto apply (1000+ companies)</span>
            <span>Free apply jobs daily</span>
            <span>AI tailored resumes + ATS score</span>
            <span>Cover letters &amp; VC boards</span>
          </div>
          <div className="lp-cta-row">
            <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-lg">
              Start free
            </Link>
            <a href="#feedback" className="lp-btn lp-btn-ghost lp-btn-lg">
              Feedback
            </a>
            <a href="#how" className="lp-btn lp-btn-ghost lp-btn-lg">
              See how it works
            </a>
          </div>
          <p className="lp-fine">
            Start free with 5 autofills (unlimited with your own API key), {FREE_DAILY_TAILOR_LIMIT} tailored resume job/day (3 regenerations/job), and {FREE_DAILY_EMAIL_CHECK_LIMIT} email checks/day.
          </p>
        </div>
        <HeroDemo />
      </div>
    </section>
  );
}

function Facts() {
  return (
    <section className="lp-facts" aria-label="At a glance">
      <div className="lp-wrap lp-facts-grid">
        {FACTS.map((f) => (
          <div className="lp-fact" key={f.label}>
            <b className="lp-display">{f.value}</b>
            <span>{f.label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Sites() {
  const names = [...SUPPORTED_SITES, ...SUPPORTED_SITES];
  return (
    <section className="lp-sites" aria-label="Supported sites">
      <div className="lp-wrap">
        <p>The extension fills applications on these sites, and tries any other form it finds.</p>
      </div>
      <div className="lp-marquee">
        <ul className="lp-marquee-track">
          {names.map((s, i) => (
            <li key={`${s}-${i}`} aria-hidden={i >= SUPPORTED_SITES.length ? true : undefined}>
              {s}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Compare() {
  return (
    <section className="lp-section">
      <div className="lp-wrap">
        <h2 className="lp-h2 lp-display">Applying is mostly the same typing, again.</h2>
        <p className="lp-sub">The forms differ. Your details do not.</p>
        <div className="lp-compare">
          <div>
            <h3>Without ApplyJobs</h3>
            <ul>
              <li>Retype your name, links, notice period and salary into every form.</li>
              <li>Edit your resume by hand for each job, and guess what the ATS wants.</li>
              <li>Write a fresh &ldquo;Why us?&rdquo; answer and cover letter at the end of a long day.</li>
              <li>Lose track of what you sent to whom.</li>
            </ul>
          </div>
          <div className="is-with">
            <h3>With ApplyJobs</h3>
            <ul>
              <li>Set your details and screening answers once. Forms fill from them.</li>
              <li>Get a resume tailored to each job, with the changes and an ATS estimate shown.</li>
              <li>Get drafts of answers and letters from your real experience, in your voice.</li>
              <li>See every job and application in one place.</li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

function Features() {
  return (
    <section className="lp-section" id="features">
      <div className="lp-wrap">
        <h2 className="lp-h2 lp-display">Everything between a job post and an interview.</h2>
        <p className="lp-sub">{TOTAL_FEATURES} features, in the order you use them.</p>
        <nav className="lp-index" aria-label="Feature groups">
          {FEATURE_GROUPS.map((g) => (
            <a key={g.id} href={`#f-${g.id}`}>
              {FEATURE_INDEX_LABELS[g.id] ?? g.title}
            </a>
          ))}
        </nav>
        <div style={{ marginTop: 32 }}>
          {FEATURE_GROUPS.map((g) => (
            <div className="lp-group" key={g.id} id={`f-${g.id}`}>
              <div className="lp-group-head">
                <h3>{g.title}</h3>
                <p>{g.intro}</p>
                <span className="lp-group-count">{g.items.length} features</span>
              </div>
              <ul className="lp-items">
                {g.items.map((f) => (
                  <li className="lp-item" key={f.title}>
                    <div className="lp-item-title">{f.title}</div>
                    <p className="lp-item-body">{f.body}</p>
                    {f.where && <span className="lp-tag">{f.where}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="lp-recruit">
            <h3 className="lp-display">Hiring? There is a recruiter side too.</h3>
            <ul>
              {RECRUITER_POINTS.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

function DeepDives() {
  return (
    <section className="lp-section" aria-label="Examples">
      <div className="lp-wrap">
        <div className="lp-deep" style={{ borderTop: 0, paddingTop: 0 }}>
          <div>
            <h3 className="lp-display">A resume that matches the job, and shows its work.</h3>
            <p>
              ApplyJobs rewrites your bullets with the job&rsquo;s keywords where they are true for you, lists the keywords your resume does not support, and shows the ATS estimate before and after. You decide what to keep.
            </p>
          </div>
          <div className="lp-panel" role="img" aria-label="Sample ATS estimate rising from 61 to 74 with keyword matches and one keyword not found in the resume">
            <div className="lp-panel-title">
              <span>Backend Engineer, Northwind</span>
              <span>Sample</span>
            </div>
            <div className="lp-score">
              <b className="from">61</b>
              <b className="to">74</b>
              <span>ATS estimate</span>
            </div>
            <div className="lp-label">Found in your resume</div>
            <div className="lp-chips">
              <span className="lp-chip">Node.js</span>
              <span className="lp-chip">PostgreSQL</span>
              <span className="lp-chip">Docker</span>
            </div>
            <div className="lp-label">Not in your resume</div>
            <div className="lp-chips">
              <span className="lp-chip is-miss">REST APIs</span>
            </div>
            <div className="lp-diff">
              <p className="rm">Worked on the order system.</p>
              <p className="add">
                Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.
                <small>Why: action-first bullet with the job&rsquo;s keywords. Same facts as your resume.</small>
              </p>
            </div>
            <p className="lp-panel-note">Sample resume. Scores depend on your resume and the job. This is an estimate, not a promise.</p>
          </div>
        </div>

        <div className="lp-deep is-flip">
          <div>
            <h3 className="lp-display">Your email template, sharpened, not replaced.</h3>
            <p>
              Save your own wording with placeholders for the recruiter, company and role. ApplyJobs can fill in the names, or improve the message and show every sentence it added or removed.
            </p>
          </div>
          <div className="lp-panel" role="img" aria-label="Sample email template with one sentence removed and one sentence added from the candidate's real experience">
            <div className="lp-panel-title">
              <span>Subject: Backend Engineer at Northwind</span>
              <span>Sample</span>
            </div>
            <div className="lp-diff">
              <p>Hi Priya,</p>
              <p className="rm">I have worked on backend services for a few years and I think I could be a good fit.</p>
              <p className="add">
                At Orbit I built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%, which is close to the payments work your team describes.
                <small>Added from your profile.</small>
              </p>
              <p>Would you be open to a short call this week?</p>
            </div>
            <p className="lp-panel-note">Your greeting, structure and sign-off stay as you wrote them.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="lp-section" id="how">
      <div className="lp-wrap">
        <h2 className="lp-h2 lp-display">From profile to submitted in four steps.</h2>
        <ol className="lp-steps">
          {STEPS.map((s, i) => (
            <li className="lp-step" key={s.title}>
              <div className="lp-step-n">{i + 1}</div>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Principles() {
  return (
    <section className="lp-band" aria-label="How ApplyJobs behaves">
      <div className="lp-wrap">
        <h2 className="lp-h2 lp-display">Built so it cannot speak for you out of turn.</h2>
        <div className="lp-principles">
          {PRINCIPLES.map((p) => (
            <div className="lp-principle" key={p.title}>
              <h3>{p.title}</h3>
              <p>{p.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Pricing() {
  return (
    <section className="lp-section" id="pricing">
      <div className="lp-wrap">
        <PricingShowcase mode="marketing" />
      </div>
    </section>
  );
}

function FeedbackSection() {
  return (
    <section className="lp-section" id="feedback">
      <div className="lp-wrap">
        <WaitlistPricingAndForm source="landing" />
      </div>
    </section>
  );
}

function Faq() {
  return (
    <section className="lp-section" id="faq">
      <div className="lp-wrap">
        <h2 className="lp-h2 lp-display">Questions people ask first.</h2>
        <div className="lp-faq">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function Final() {
  return (
    <section className="lp-final">
      <div className="lp-wrap">
        <h2 className="lp-display">Send the applications. Skip the retyping.</h2>
        <div className="lp-cta-row">
          <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-lg">
            Start free
          </Link>
          <Link href="/login" className="lp-btn lp-btn-ghost lp-btn-lg">
            Sign in
          </Link>
          <a href="#feedback" className="lp-btn lp-btn-ghost lp-btn-lg">
            Feedback
          </a>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="lp-footer">
      <div className="lp-wrap lp-footer-in">
        <span>ApplyJobs. An assistant for job applications. You review and submit.</span>
        <nav aria-label="Footer">
          {NAV.map((n) => (
            <a key={n.href} href={n.href}>
              {n.label}
            </a>
          ))}
          <Link href="/login">Sign in</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <a href="/llms.txt">AI guide</a>
        </nav>
      </div>
    </footer>
  );
}

export function LandingPage() {
  return (
    <div className="lp">
      <Header />
      <main>
        <Hero />
        <InteractiveFeaturesCard />
        <Facts />
        <Sites />
        <Compare />
        <Features />
        <DeepDives />
        <HowItWorks />
        <Principles />
        <Pricing />
        <FeedbackSection />
        <Faq />
        <Final />
      </main>
      <Footer />
    </div>
  );
}
