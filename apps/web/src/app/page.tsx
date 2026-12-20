import type { Metadata } from 'next';
import { HomeClient } from '@/components/home-client';
import {
  SEO_KEYWORDS,
  buildFaqJsonLd,
  buildHowToJsonLd,
  buildOrganizationJsonLd,
  buildSoftwareApplicationJsonLd,
  buildWebSiteJsonLd,
  getSiteUrl,
} from '@/lib/seo';

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  title: 'ApplyJobs — Free Auto Apply, Free Apply Jobs & AI Resume Tailor',
  description:
    'Free auto apply and free apply jobs in your Chrome: discover roles, tailor your resume honestly with ATS score estimates, and autofill 1000+ company career sites (Greenhouse, Lever, Ashby, Workday, LinkedIn, Naukri, Internshala, Wellfound). Free daily plan + ₹49/mo student tier.',
  keywords: SEO_KEYWORDS,
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'ApplyJobs — Free Auto Apply & Free Apply Jobs Workspace',
    description:
      'Discover jobs & 12+ startup boards, tailor resumes from real experience, run free auto apply across 1000+ company career sites in Chrome, write cover letters & verify recruiter emails.',
    url: siteUrl,
    siteName: 'ApplyJobs',
    type: 'website',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ApplyJobs — Free Auto Apply Chrome Extension & ATS Resume Tailor',
    description:
      'Free auto apply across 1000+ company career sites & Indian job portals in Chrome, truthful resume tailoring, 12+ YC/Wellfound boards, free daily tier or ₹49/mo for students.',
  },
};

export default function HomePage() {
  const jsonLdGraphs = [
    buildOrganizationJsonLd(siteUrl),
    buildWebSiteJsonLd(siteUrl),
    buildSoftwareApplicationJsonLd(siteUrl),
    buildHowToJsonLd(siteUrl),
    buildFaqJsonLd(),
  ];

  return (
    <>
      {jsonLdGraphs.map((graph, index) => (
        <script
          key={index}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(graph).replace(/</g, '\\u003c') }}
        />
      ))}
      <HomeClient />
    </>
  );
}
