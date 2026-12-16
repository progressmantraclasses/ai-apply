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
  title: 'ApplyPilot — AI Resume Tailor, Chrome Job Autofill & ATS Assistant',
  description:
    'Find jobs, tailor your resume honestly with ATS score estimates, and autofill applications on 55+ sites (Greenhouse, Lever, Ashby, Workday, LinkedIn, Naukri, Internshala, Wellfound) inside your Chrome. Free daily tier + ₹49/mo student plan.',
  keywords: SEO_KEYWORDS,
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'ApplyPilot — Stop retyping yourself into every job application',
    description:
      'Discover jobs & startup boards, tailor resumes from real experience, autofill 55+ career sites in Chrome, write cover letters & verify recruiter emails. Free daily plan + ₹49/mo for students.',
    url: siteUrl,
    siteName: 'ApplyPilot',
    type: 'website',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ApplyPilot — AI Job Application Autofill & ATS Resume Tailor',
    description:
      'Autofill 55+ ATS & Indian job portals in Chrome, tailor resumes truthfully, search YC/Wellfound/VC boards, and start free daily or ₹49/mo for students.',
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
          dangerouslySetInnerHTML={{ __html: JSON.stringify(graph) }}
        />
      ))}
      <HomeClient />
    </>
  );
}
