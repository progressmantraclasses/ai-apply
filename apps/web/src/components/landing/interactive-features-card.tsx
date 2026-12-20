'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Chrome, Compass, FileText, Mail, Sparkles } from 'lucide-react';

interface InteractiveFeatureTab {
  id: string;
  title: string;
  shortTitle: string;
  subtitle: string;
  where: string;
  headline: string;
  description: string;
  highlights: string[];
  previewLabel: string;
  previewBadge: string;
  previewItems: Array<{ label: string; value: string; tone?: 'go' | 'warn' }>;
}

const FEATURE_TABS: InteractiveFeatureTab[] = [
  {
    id: 'autofill',
    title: 'Chrome Autofill & Auto-Apply Queue',
    shortTitle: 'Autofill & Queue',
    subtitle: '1000+ company career sites filled inside your Chrome',
    where: 'Chrome extension',
    headline: 'Queue jobs once and let the extension fill each application.',
    description:
      'Works inside your own signed-in Chrome across Greenhouse, Lever, Ashby, Workday, LinkedIn Easy Apply, Wellfound, Naukri, Internshala, and Google Forms. Pauses on verification checks and lets you review before submit.',
    highlights: [
      'Attaches your chosen or job-tailored resume PDF automatically',
      'Fills dropdowns, multi-step Workday pages, and Yes/No screening rules',
      'Stops cleanly when reCAPTCHA or final review is reached',
    ],
    previewLabel: 'Queue Run · 3 jobs queued',
    previewBadge: 'Verified fill',
    previewItems: [
      { label: 'Stripe · Backend Intern (Greenhouse)', value: '14/14 fields filled · Ready', tone: 'go' },
      { label: 'Linear · Product Engineer (Ashby)', value: 'Tailored PDF attached · Filled', tone: 'go' },
      { label: 'Company Portal · CAPTCHA gate', value: 'Paused for your click', tone: 'warn' },
    ],
  },
  {
    id: 'resume',
    title: 'AI Resume Tailoring & ATS Score',
    shortTitle: 'Resume & ATS',
    subtitle: 'Keyword-grounded rewrites with transparent diffs',
    where: 'Web app',
    headline: 'One base resume, tailored honestly for every role.',
    description:
      'Parses your PDF/DOCX once, checks every rewrite against your real profile so nothing is fabricated, and displays your estimated ATS score before and after across 3 exportable templates.',
    highlights: [
      'Side-by-side bullet changes with why each keyword was added',
      'Lists missing keywords your resume does not support instead of inventing them',
      'Exports clean PDF and DOCX on Classic, Compact, or Modern layouts',
    ],
    previewLabel: 'ATS Estimate · Before 61 → 78',
    previewBadge: 'Grounded',
    previewItems: [
      { label: 'Matched keywords added', value: 'Node.js, PostgreSQL, REST APIs', tone: 'go' },
      { label: 'Missing in your profile', value: 'Kubernetes (left out truthfully)', tone: 'warn' },
      { label: 'Free daily allowance', value: '1 tailored job/day (+3 regens) & 5 free autofills' },
    ],
  },
  {
    id: 'answers',
    title: 'Smart Answers & Writing Voice',
    shortTitle: 'Answers & Voice',
    subtitle: 'Saved screening facts + personalized long answers',
    where: 'Web app + extension',
    headline: 'Never guess sponsorship, notice period, or “Why this role?”.',
    description:
      'Fixed questions use exact answers you set once. Open-ended prompts draft from your real projects in your chosen writing voice and save approved answers in your Answer Bank.',
    highlights: [
      'Work authorization, visa, relocation & salary rules stay deterministic',
      'Set your tone, signature, and banned phrases so drafts sound like you',
      'Answer Bank reuses verified answers automatically on future portals',
    ],
    previewLabel: 'Writing Profile · Direct & Technical',
    previewBadge: 'No fluff',
    previewItems: [
      { label: 'Need visa sponsorship?', value: 'No (from Screening Rules)', tone: 'go' },
      { label: '“Why Northwind?” draft', value: 'Uses Orbit order-sync project metrics', tone: 'go' },
      { label: 'Saved in Answer Bank', value: 'Reused on similar Greenhouse prompts' },
    ],
  },
  {
    id: 'outreach',
    title: 'Cover Letters & Email Finder',
    shortTitle: 'Outreach & Emails',
    subtitle: 'Tailored letters, Gmail outreach & SMTP verification',
    where: 'Web app',
    headline: 'Reach hiring managers with checked emails and sharp notes.',
    description:
      'Generate role-specific cover letters or recruiter outreach drafts from your own templates, send directly via connected Gmail, and check whether company emails can actually receive mail.',
    highlights: [
      'Checks MX records, STARTTLS SMTP probing, and 95% role-inbox likelihood',
      'Supports {{company}} and {{role}} templates with diff-highlighted edits',
      'Exports tailored cover letters in PDF or DOCX',
    ],
    previewLabel: 'Domain Check · @company.in',
    previewBadge: 'SMTP checked',
    previewItems: [
      { label: 'careers@company.in', value: 'MX active · 95% likely real', tone: 'go' },
      { label: 'Gmail integration', value: 'Attach tailored resume PDF in 1 click' },
      { label: 'Free daily allowance', value: '10 email checks/day included' },
    ],
  },
  {
    id: 'discover',
    title: 'Discover Jobs & Startup Boards',
    shortTitle: 'Discover & Boards',
    subtitle: 'Paste ATS links or search Wellfound, YC & VC boards',
    where: 'Web app + extension',
    headline: 'Company boards, startup roles, and recruiter posts in one queue.',
    description:
      'Paste any Greenhouse, Lever, Ashby, Workable or SmartRecruiters board, search 12 VC & startup boards inside Chrome, and see transparent match scores based on your skills and experience.',
    highlights: [
      'Scores every job cleanly: 55% skills, 20% experience, 15% location, 10% work-type',
      'Filter specifically for Internships, Fresher / New Grad, or Full-Time roles',
      'Recruiter-posted jobs include company-domain verified startup openings',
    ],
    previewLabel: 'Match Score · 86% Fit',
    previewBadge: 'Fresher friendly',
    previewItems: [
      { label: 'Startup & VC boards', value: 'YC, Wellfound, Sequoia, a16z, Peak XV', tone: 'go' },
      { label: 'Role level filter', value: 'Internship & 0-1 yr roles highlighted' },
      { label: '1-click action', value: 'Send straight to Auto-Apply Queue' },
    ],
  },
];

const ICONS = [Chrome, FileText, Sparkles, Mail, Compass];

export function InteractiveFeaturesCard() {
  const [activeId, setActiveId] = useState<string>(FEATURE_TABS[0].id);
  const currentIndex = Math.max(
    0,
    FEATURE_TABS.findIndex((t) => t.id === activeId),
  );
  const current = FEATURE_TABS[currentIndex] ?? FEATURE_TABS[0];

  return (
    <section className="lp-inter-section" id="main-features" aria-label="Interactive main features showcase">
      <div className="lp-wrap">
        <h2 className="lp-h2 lp-display" style={{ fontSize: 'clamp(28px, 4.2vw, 42px)' }}>
          See every core workflow in one place.
        </h2>
        <p className="lp-sub" style={{ marginTop: 10 }}>
          Click any feature tab to inspect what ApplyJobs automates — and where you stay in control.
        </p>

        <div className="lp-inter">
          <div className="lp-inter-tabs" role="tablist" aria-label="Main features">
            {FEATURE_TABS.map((tab, idx) => {
              const Icon = ICONS[idx] ?? Sparkles;
              const selected = tab.id === current.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className="lp-inter-tab"
                  onClick={() => setActiveId(tab.id)}
                >
                  <span className="lp-inter-icon">
                    <Icon size={17} />
                  </span>
                  <span>
                    <strong>{tab.title}</strong>
                    <small>{tab.subtitle}</small>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="lp-inter-stage" role="tabpanel">
            <div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
                <span className="lp-tag" style={{ marginTop: 0 }}>{current.where}</span>
                <span style={{ fontSize: 13, color: 'var(--lp-faint)', fontFamily: 'var(--lp-mono), monospace' }}>
                  {currentIndex + 1} / {FEATURE_TABS.length}
                </span>
              </div>
              <h3 className="lp-display">{current.headline}</h3>
              <p>{current.description}</p>

              <ul className="lp-inter-bullets">
                {current.highlights.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="lp-inter-preview">
              <div className="lp-inter-preview-head">
                <span>{current.previewLabel}</span>
                <span className="lp-src is-go">{current.previewBadge}</span>
              </div>
              <div style={{ display: 'grid', gap: 8 }}>
                {current.previewItems.map((row) => (
                  <div
                    key={row.label}
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 0',
                      borderTop: '1px solid var(--lp-line)',
                      fontSize: 13.5,
                    }}
                  >
                    <span style={{ color: 'var(--lp-muted)' }}>{row.label}</span>
                    <span
                      className={`lp-src${row.tone === 'go' ? ' is-go' : row.tone === 'warn' ? ' is-warn' : ''}`}
                    >
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lp-inter-foot">
              <Link
                href="/login?mode=signup"
                className="lp-btn lp-btn-primary lp-btn-sm"
              >
                Start free
              </Link>
              <a href="#feedback" className="lp-btn lp-btn-ghost lp-btn-sm">
                Feedback
              </a>
              <a href="#pricing" className="lp-btn lp-btn-ghost lp-btn-sm">
                See pricing
              </a>
              <a href="#features" style={{ fontSize: 13.5, color: 'var(--lp-muted)', marginLeft: 'auto' }}>
                View all features ↓
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
