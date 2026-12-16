import {
  FREE_DAILY_EMAIL_CHECK_LIMIT,
  FREE_DAILY_TAILOR_LIMIT,
  PRICING_CATALOG,
} from '@applypilot/config';
import { FAQ, FEATURE_GROUPS, STEPS, SUPPORTED_SITES } from '@/components/landing/landing-data';

export function getSiteUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_WEB_URL ||
    'https://applypilot.in';
  return raw.replace(/\/+$/, '');
}

export const SEO_KEYWORDS: string[] = [
  'ApplyPilot',
  'AI job application assistant',
  'Chrome extension job autofill',
  'autofill job applications Chrome',
  'AI resume tailor',
  'ATS resume optimizer',
  'ATS score checker India',
  'resume keyword matcher',
  'Workday autofill Chrome extension',
  'Greenhouse autofill extension',
  'Lever job application autofill',
  'Ashby application autofill',
  'LinkedIn Easy Apply assistant',
  'Naukri job autofill',
  'Internshala internship autofill',
  'Wellfound startup jobs autofill',
  'YC Work at a Startup search',
  'VC job board search Chrome',
  'AI cover letter generator India',
  'recruiter email finder India',
  'SMTP email verifier',
  'student job search tool 49 rupees',
  'free AI resume tailor daily',
  'fresher job application tracker',
  'BYOK Gemini Groq AI job search',
];

export function buildOrganizationJsonLd(siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'ApplyPilot',
    url: siteUrl,
    description:
      'ApplyPilot is an AI job application assistant and Chrome extension that tailors resumes truthfully, fills applications on 55+ career sites, finds startup roles, and checks recruiter emails.',
  };
}

export function buildWebSiteJsonLd(siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'ApplyPilot',
    url: siteUrl,
    inLanguage: 'en-IN',
    description:
      'Find jobs, tailor your resume to each role, fill applications in your own Chrome across 55+ ATS & career sites, and write grounded recruiter outreach.',
  };
}

export function buildSoftwareApplicationJsonLd(siteUrl: string) {
  const featureList = [
    ...FEATURE_GROUPS.flatMap((group) => group.items.map((item) => item.title)),
    `Supports ${SUPPORTED_SITES.join(', ')}`,
  ];

  const offers = [
    {
      '@type': 'Offer',
      name: 'Free Daily Plan',
      price: '0',
      priceCurrency: 'INR',
      description: `Every feature included with ${FREE_DAILY_TAILOR_LIMIT} tailored resumes and ${FREE_DAILY_EMAIL_CHECK_LIMIT} email checks per day.`,
      url: `${siteUrl}/#pricing`,
    },
    ...PRICING_CATALOG.map((tier) => ({
      '@type': 'Offer',
      name: `${tier.name} Monthly Plan`,
      price: String(tier.monthlyInr),
      priceCurrency: 'INR',
      description: `${tier.tagline}. 3-month pass ₹${tier.threeMonthPassInr}; yearly ₹${tier.yearlyInr}.`,
      url: `${siteUrl}/pricing`,
    })),
  ];

  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'ApplyPilot',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Google Chrome, Web',
    url: siteUrl,
    description:
      'AI job search workspace and Chrome autofill extension for tailoring ATS resumes honestly, filling 55+ ATS forms (Greenhouse, Lever, Ashby, Workday, LinkedIn, Naukri, Internshala, Wellfound), writing cover letters, and verifying recruiter emails.',
    featureList,
    offers,
  };
}

export function buildHowToJsonLd(siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: 'How to apply to jobs faster with ApplyPilot without fabricating your resume',
    description:
      'Set up your verified profile once, tailor your resume per role, autofill forms in your Chrome extension, and review before submitting.',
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
