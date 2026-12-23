import React from 'react';
import Link from 'next/link';
import { BrandMark } from '@/components/brand-logo';

const COLUMNS: Array<{ title: string; links: Array<[label: string, href: string]> }> = [
  {
    title: 'Product',
    links: [
      ['How it works', '#how'],
      ['Supported sites', '#sites'],
      ['Proof', '#proof'],
      ['Pricing', '#pricing'],
      ['Questions', '#faq'],
      ['Sign in', '/login'],
    ],
  },
  {
    title: 'Features',
    links: [
      ['Find jobs', '#f-find'],
      ['Prepare your resume', '#f-prepare'],
      ['Autofill and apply', '#f-apply'],
      ['Reach recruiters', '#f-reach'],
      ['Track applications', '#f-track'],
    ],
  },
  { title: 'Hiring', links: [['Recruiter portal', '/recruiter']] },
  {
    title: 'Company',
    links: [
      ['Feedback', '#feedback'],
      ['Contact', 'mailto:contact@codespirit.in'],
      ['Privacy policy', '/privacy'],
      ['Terms of service', '/terms'],
      ['AI guide', '/llms.txt'],
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="lp-foot">
      <div className="lp-foot-in">
        <div className="lp-foot-top">
          <div className="lp-foot-about">
            <Link href="/" className="lp-brand lp-display" aria-label="ApplyJobs home">
              <BrandMark size={28} />
              ApplyJobs
            </Link>
            <p>An assistant for job applications. It fills the forms, you review and submit.</p>
            <span>Web and Chrome extension</span>
          </div>
          {COLUMNS.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <h2>{c.title}</h2>
              {c.links.map(([label, href]) =>
                href.startsWith('/') && !href.endsWith('.txt') ? (
                  <Link key={label} href={href}>
                    {label}
                  </Link>
                ) : (
                  <a key={label} href={href}>
                    {label}
                  </a>
                ),
              )}
            </nav>
          ))}
        </div>
        <svg className="lp-foot-word" viewBox="0 0 1000 232" aria-hidden focusable="false">
          <text x="-6" y="182" textLength="1010" lengthAdjust="spacingAndGlyphs">
            ApplyJobs
          </text>
        </svg>
        <div className="lp-foot-end">
          <span>© {new Date().getFullYear()} ApplyJobs. All rights reserved.</span>
          <span>applyjobs.in</span>
        </div>
      </div>
    </footer>
  );
}
