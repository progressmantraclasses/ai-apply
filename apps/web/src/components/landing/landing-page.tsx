'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { Download, Menu, Moon, Sun, X } from 'lucide-react';
import { PLAN_LIMITS } from '@applypilot/config';
import { BrandMark } from '@/components/brand-logo';
import { useTheme } from '@/components/providers';
import { featurePath, type FeatureSlug } from '@/lib/feature-links';
import { HeroDemo } from './hero-demo';
import { FeatureArt } from './feature-art';
import { usePlayOnView } from './motion';
import { PricingShowcase } from './pricing-section';
import { Proof, SiteWall } from './proof';
import { SiteFooter } from './site-footer';
import { SlowScroll } from './slow-scroll';
import { Story } from './story';
import { WaitlistPricingAndForm } from './waitlist-card';
import { CHROME_WEB_STORE_URL, FAQ, FEATURE_GROUPS } from './landing-data';
import './landing.css';
import './landing-motion.css';

const TOTAL_FEATURES = FEATURE_GROUPS.reduce((n, g) => n + g.items.length, 0);

const NAV = [
  { href: '#how', label: 'How it works' },
  { href: '#features', label: 'Features' },
  { href: '#proof', label: 'Proof' },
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
        <Link href="/" className="lp-brand lp-display" aria-label="JobSpirit home">
          <BrandMark size={30} />
          JobSpirit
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
            <Link href="/login" className="lp-btn lp-btn-ghost lp-btn-block">
              Sign in
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}

const HERO_LINKS: Array<[label: string, slug: FeatureSlug]> = [
  ['AI tailored resumes', 'ai-resume-tailor'],
  ['ATS score', 'ats-score-checker'],
];

function Hero() {
  return (
    <SlowScroll hold={0.6}>
      <section className="lp-hero2">
        <div className="lp-wrap lp-hero2-in">
          <div className="lp-hero2-copy">
            <p className="lp-pill">
              <i aria-hidden /> Free auto apply in your Chrome
            </p>
            <h1 className="lp-display">Stop retyping yourself into every application.</h1>
            <p className="lp-lead">
              JobSpirit finds jobs, tailors your resume to each one and fills the forms. You check and press submit.
            </p>
            <ul className="lp-hero2-chips">
              {HERO_LINKS.map(([label, slug]) => (
                <li key={slug}>
                  <Link href={featurePath(slug)}>{label}</Link>
                </li>
              ))}
              <li>
                <a
                  href={CHROME_WEB_STORE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="is-ext"
                >
                  <Download size={14} aria-hidden />
                  Download Chrome extension
                </a>
              </li>
            </ul>
            <div className="lp-cta-row">
              <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-lg">
                Start free
              </Link>
              <a href="#how" className="lp-btn lp-btn-ghost lp-btn-lg">
                See how it works
              </a>
            </div>
            <p className="lp-fine">
              Free: {PLAN_LIMITS.FREE.autofills} autofills, plus {PLAN_LIMITS.FREE.tailoredResumesPerDay} tailored resume, {PLAN_LIMITS.FREE.aiEmailsPerDay} emails and{' '}
              {PLAN_LIMITS.FREE.linkedinMessagesPerDay} LinkedIn messages a day.
            </p>
          </div>
          <HeroDemo />
        </div>
      </section>
    </SlowScroll>
  );
}

function Features() {
  const ref = useRef<HTMLElement>(null);
  usePlayOnView(ref);
  return (
    <section className="lp-section lp-features" id="features" ref={ref}>
      <SlowScroll hold={0.4} anchors={FEATURE_GROUPS.map((g) => `f-${g.id}`)}>
        <div className="lp-wrap">
          <div className="lp-head">
            <h2 className="lp-h2 lp-display">All {TOTAL_FEATURES} features at a glance.</h2>
            <p className="lp-sub">
              The pictures tell you most of it. For the details, <Link href="/features" style={{ textDecoration: 'underline' }}>read about each feature</Link>.
            </p>
          </div>
          {FEATURE_GROUPS.map((g) => (
            <div className="lp-fg" key={g.id} data-anchor={`f-${g.id}`}>
              <div className="lp-fg-head" data-stick="">
                <h3 className="lp-display">{g.title}</h3>
                <p>{g.intro}</p>
              </div>
              <ul className={g.items.length % 3 === 1 ? 'is-four' : undefined}>
                {g.items.map((f) => (
                  <li key={f.id} data-play="" data-stop="">
                    <FeatureArt id={f.id} />
                    <h4>{f.title}</h4>
                    <p>{f.body}</p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </SlowScroll>
      <p className="lp-wrap lp-hiring">
        <strong>Hiring?</strong> Post roles with your own questions, using your company email.{' '}
        <Link href="/recruiter">Open the recruiter portal</Link>
      </p>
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
        <dl className="lp-qs">
          {FAQ.map((f) => (
            <div key={f.q}>
              <dt>{f.q}</dt>
              <dd>{f.a}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Final() {
  return (
    <section className="lp-end">
      <div className="lp-wrap">
        <h2 className="lp-display">Send the applications. Skip the retyping.</h2>
        <Link href="/login?mode=signup" className="lp-btn lp-btn-lg">
          Start free
        </Link>
      </div>
    </section>
  );
}

export function LandingPage() {
  return (
    <div className="lp">
      <Header />
      <main>
        <Hero />
        <Story />
        <SiteWall />
        <Features />
        <Proof />
        <Pricing />
        <FeedbackSection />
        <Faq />
        <Final />
      </main>
      <SiteFooter />
    </div>
  );
}
