import type { Metadata } from 'next';
import { PLAN_LIMITS, PRICING_CATALOG } from '@applypilot/config';
import { FAQ, FEATURE_GROUPS, SUPPORTED_SITES } from '@/components/landing/landing-data';
import { featurePath } from './feature-links';
import type { FeaturePage } from './feature-pages';

const FALLBACK_URL = 'https://jobspirit.shivamtiwari.me';

/**
 * Public address of this site, used in canonicals, the sitemap and structured data.
 * A production build must never publish localhost, which is what the repo-root .env holds.
 */
export function getSiteUrl(): string {
  const isLocal = (url: string) => /\/\/(localhost|127\.0\.0\.1)/.test(url);
  const url = [process.env.NEXT_PUBLIC_SITE_URL, process.env.NEXT_PUBLIC_WEB_URL].find(
    (u) => u && !(process.env.NODE_ENV === 'production' && isLocal(u)),
  );
  return (url || FALLBACK_URL).replace(/\/+$/, '');
}

interface PageMeta {
  title: string;
  description: string;
  path: string;
  /** Use the title as it is, without " | JobSpirit" at the end. */
  absoluteTitle?: boolean;
}

/** Title, description, canonical and share tags for one public page. Share tags are not merged with the root layout's. */
export function pageMetadata({ title, description, path, absoluteTitle }: PageMeta): Metadata {
  const full = absoluteTitle ? title : `${title} | JobSpirit`;
  return {
    title: { absolute: full },
    description,
    alternates: { canonical: path },
    openGraph: {
      title: full,
      description,
      url: path,
      siteName: 'JobSpirit',
      type: 'website',
      locale: 'en_IN',
      images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'JobSpirit: free auto apply and tailored resumes in Chrome' }],
    },
    twitter: { card: 'summary_large_image', title: full, description, images: ['/twitter-image'] },
  };
}

export function buildOrganizationJsonLd(siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${siteUrl}/#organization`,
    name: 'JobSpirit',
    alternateName: ['Job Spirit', 'JobSpirit AI'],
    url: siteUrl,
    logo: `${siteUrl}/icon-192.png`,
    email: 'contact@codespirit.in',
    description:
      'JobSpirit is a free auto apply and AI job application assistant with a Chrome extension that tailors resumes truthfully, fills applications on 1000+ company career sites, finds startup roles, and checks recruiter emails.',
  };
}

export function buildWebSiteJsonLd(siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${siteUrl}/#website`,
    name: 'JobSpirit',
    alternateName: 'Job Spirit',
    publisher: { '@id': `${siteUrl}/#organization` },
    url: siteUrl,
    inLanguage: 'en-IN',
    description:
      'JobSpirit workspace and Chrome extension to free auto apply to jobs across 1000+ company career pages & ATS portals, tailor resumes truthfully, search 12+ YC/Wellfound VC boards, and verify recruiter emails.',
  };
}

export function buildSoftwareApplicationJsonLd(siteUrl: string) {
  const featureList = [
    'Free Auto Apply Chrome Extension',
    `Free Daily Tier (${PLAN_LIMITS.FREE.tailoredResumesPerDay} tailored resume job, ${PLAN_LIMITS.FREE.aiEmailsPerDay} AI emails & ${PLAN_LIMITS.FREE.linkedinMessagesPerDay} LinkedIn messages/day)`,
    ...FEATURE_GROUPS.flatMap((group) => group.items.map((item) => item.title)),
    `Supports ${SUPPORTED_SITES.join(', ')}`,
  ];

  const offers = [
    {
      '@type': 'Offer',
      name: 'JobSpirit Free Daily Plan',
      price: '0',
      priceCurrency: 'INR',
      description: `Free every day: ${PLAN_LIMITS.FREE.tailoredResumesPerDay} tailored resume job, ${PLAN_LIMITS.FREE.aiEmailsPerDay} AI emails and ${PLAN_LIMITS.FREE.linkedinMessagesPerDay} LinkedIn messages.`,
      url: `${siteUrl}/pricing`,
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
    '@id': `${siteUrl}/#app`,
    name: 'JobSpirit',
    alternateName: 'Job Spirit',
    publisher: { '@id': `${siteUrl}/#organization` },
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Google Chrome, Web',
    isAccessibleForFree: true,
    url: siteUrl,
    image: `${siteUrl}/opengraph-image`,
    description:
      'JobSpirit is a free auto apply and AI job search workspace + Chrome autofill extension for tailoring ATS resumes honestly, filling 1000+ company career portals (Greenhouse, Lever, Ashby, Workday, LinkedIn, Naukri, Internshala, Wellfound), writing cover letters, and verifying recruiter emails.',
    featureList,
    offers,
  };
}

export function buildFeaturePageJsonLd(siteUrl: string, page: FeaturePage) {
  const url = `${siteUrl}${featurePath(page.slug)}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': url,
    url,
    name: page.title,
    description: page.description,
    inLanguage: 'en-IN',
    isPartOf: { '@id': `${siteUrl}/#website` },
    about: { '@id': `${siteUrl}/#app` },
    publisher: { '@id': `${siteUrl}/#organization` },
  };
}

export function buildBreadcrumbJsonLd(siteUrl: string, trail: Array<[name: string, path: string]>) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${siteUrl}${path}` })),
  };
}

export function buildFaqJsonLd(faq: Array<{ q: string; a: string }> = FAQ) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  };
}
