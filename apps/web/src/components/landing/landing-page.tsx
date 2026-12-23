'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { FREE_DAILY_EMAIL_CHECK_LIMIT, FREE_DAILY_TAILOR_LIMIT } from '@applypilot/config';
import { BrandMark } from '@/components/brand-logo';
import { useTheme } from '@/components/providers';
import { HeroDemo } from './hero-demo';
import { FEATURE_COUNT, FeatureReel } from './feature-reel';
import { PricingShowcase } from './pricing-section';
import { Proof, SiteWall } from './proof';
import { SiteFooter } from './site-footer';
import { Story } from './story';
import { WaitlistPricingAndForm } from './waitlist-card';
import { FAQ } from './landing-data';
import './landing.css';
import './landing-motion.css';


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

function Hero() {
  return (
    <section className="lp-hero2">
      <div className="lp-wrap">
        <h1 className="lp-display">Stop retyping yourself into every application.</h1>
        <div className="lp-hero2-row">
          <p className="lp-lead">
            ApplyJobs finds jobs, tailors your resume and fills the forms in your Chrome. You check and press submit.
          </p>
          <div>
            <div className="lp-cta-row">
              <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-lg">
                Start free
              </Link>
              <a href="#how" className="lp-btn lp-btn-ghost lp-btn-lg">
                See how it works
              </a>
            </div>
            <p className="lp-fine">
              Free: 5 autofills, plus {FREE_DAILY_TAILOR_LIMIT} tailored resume and {FREE_DAILY_EMAIL_CHECK_LIMIT} email checks a day.
            </p>
          </div>
        </div>
        <HeroDemo />
      </div>
    </section>
  );
}

function Features() {
  return (
    <div id="features">
      <div className="lp-wrap lp-reel-head">
        <h2 className="lp-h2 lp-display">All {FEATURE_COUNT} features, one at a time.</h2>
        <p className="lp-sub">Keep scrolling. Each one stops and shows you what it does.</p>
      </div>
      <FeatureReel />
      <p className="lp-wrap lp-hiring" id="after-features">
        <strong>Hiring?</strong> Post roles with your own questions, using your company email.{' '}
        <Link href="/recruiter">Open the recruiter portal</Link>
      </p>
    </div>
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
