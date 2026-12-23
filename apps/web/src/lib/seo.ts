import {
  PLAN_LIMITS,
  PRICING_CATALOG,
} from '@applypilot/config';
import { FAQ, FEATURE_GROUPS, STEPS, SUPPORTED_SITES } from '@/components/landing/landing-data';

export function getSiteUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_WEB_URL ||
    'https://applyjobs.in';
  return raw.replace(/\/+$/, '');
}

export const SEO_KEYWORDS: string[] = [
  'ApplyJobs',
  'Apply Jobs',
  'free apply jobs',
  'free auto apply',
  'free auto apply jobs',
  'free job application autofill',
  'auto apply jobs Chrome extension free',
  'apply jobs automatically',
  'AI job application assistant',
  'Chrome extension job autofill',
  'AI resume tailor free',
  'ATS resume optimizer',
  'ATS score checker India',
  'resume keyword matcher',
  'Workday autofill Chrome extension',
  'Greenhouse autofill extension',
  'Lever job application autofill',
  'Ashby application autofill',
  'LinkedIn Easy Apply assistant',
  'LinkedIn free auto apply',
  'Naukri job autofill',
  'Internshala free auto apply',
  'Wellfound startup jobs autofill',
  'YC Work at a Startup search',
  'VC job board search Chrome',
  'AI cover letter generator India',
  'recruiter email finder India',
  'SMTP email verifier',
  'student job search tool 49 rupees',
  'free daily auto apply resume tailor',
  'fresher internship autofill India',
  'BYOK Gemini Groq AI job search',
];

export function buildOrganizationJsonLd(siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'ApplyJobs',
    alternateName: ['Apply Jobs', 'ApplyJobs AI'],
    url: siteUrl,
    logo: `${siteUrl}/logo.svg`,
    description:
      'ApplyJobs is a free auto apply and AI job application assistant with a Chrome extension that tailors resumes truthfully, fills applications on 1000+ company career sites, finds startup roles, and checks recruiter emails.',
  };
}

export function buildWebSiteJsonLd(siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'ApplyJobs',
    alternateName: ['Free Apply Jobs', 'Free Auto Apply'],
    url: siteUrl,
    inLanguage: 'en-IN',
    description:
      'Free apply jobs workspace and Chrome extension to auto apply to jobs across 1000+ company career pages & ATS portals, tailor resumes truthfully, search 12+ YC/Wellfound VC boards, and verify recruiter emails.',
  };
}

export function buildSoftwareApplicationJsonLd(siteUrl: string) {
  const featureList = [
    'Free Auto Apply Chrome Extension',
    `Free Apply Jobs Daily Tier (${PLAN_LIMITS.FREE.tailoredResumesPerDay} tailored resume job, ${PLAN_LIMITS.FREE.aiEmailsPerDay} AI emails & ${PLAN_LIMITS.FREE.linkedinMessagesPerDay} LinkedIn messages/day)`,
    ...FEATURE_GROUPS.flatMap((group) => group.items.map((item) => item.title)),
    `Supports ${SUPPORTED_SITES.join(', ')}`,
  ];

  const offers = [
    {
      '@type': 'Offer',
      name: 'Free Apply Jobs & Auto Apply Daily Plan',
      price: '0',
      priceCurrency: 'INR',
      description: `Free every day: ${PLAN_LIMITS.FREE.tailoredResumesPerDay} tailored resume job, ${PLAN_LIMITS.FREE.aiEmailsPerDay} AI emails and ${PLAN_LIMITS.FREE.linkedinMessagesPerDay} LinkedIn messages.`,
      url: `${siteUrl}/#pricing`,
    },
    ...PRICING_CATALOG.map((tier) => ({
      '@type': 'Offer',
      name: `${tier.name} Monthly Plan`,
      price: String(tier.monthlyInr),
      priceCurrency: 'INR',
      description: `${tier.tagline}. 3-month pass INR ${tier.threeMonthPassInr}; yearly INR ${tier.yearlyInr}.`,
      url: `${siteUrl}/pricing`,
    })),
  ];

  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'ApplyJobs',
    alternateName: ['Apply Jobs', 'Free Auto Apply', 'Free Apply Jobs Extension'],
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Google Chrome, Web',
    isAccessibleForFree: true,
    url: siteUrl,
    image: `${siteUrl}/opengraph-image`,
    description:
      'Free auto apply and AI job search workspace + Chrome autofill extension for tailoring ATS resumes honestly, filling 1000+ company career portals (Greenhouse, Lever, Ashby, Workday, LinkedIn, Naukri, Internshala, Wellfound), writing cover letters, and verifying recruiter emails.',
    keywords: 'free apply jobs, free auto apply, Chrome job autofill, ATS resume tailor, India internships',
    featureList,
    offers,
  };
}

export function buildHowToJsonLd(siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: 'How to free auto apply to jobs with ApplyJobs without fabricating your resume',
    description:
      'Set up your verified profile once, tailor your resume per role, run free auto apply in your Chrome extension, and review before submitting.',
    step: STEPS.map((step, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      name: step.title,
      text: step.body,
      url: `${siteUrl}/#how`,
    })),
  };
}

export function buildFaqJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.a,
      },
    })),
  };
}
