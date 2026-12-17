import type { Metadata } from 'next';
import Script from 'next/script';
import { Providers } from '@/components/providers';
import { SEO_KEYWORDS, getSiteUrl } from '@/lib/seo';
import './globals.css';

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'ApplyJobs — Free Auto Apply, Free Apply Jobs & AI Resume Tailor',
    template: '%s | ApplyJobs',
  },
  description:
    'ApplyJobs lets you free apply jobs & run free auto apply in your own Chrome: discovers roles and 12+ startup boards, tailors your resume truthfully with ATS scores, fills 1000+ company career sites, writes cover letters, and checks recruiter emails. Free daily tier + ₹49/mo student plan.',
  applicationName: 'ApplyJobs',
  keywords: SEO_KEYWORDS,
  authors: [{ name: 'ApplyJobs', url: siteUrl }],
  creator: 'ApplyJobs',
  publisher: 'ApplyJobs',
  category: 'Careers & Productivity Software',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '32x32' },
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon-32x32.png', type: 'image/png', sizes: '32x32' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    shortcut: ['/favicon.ico'],
    apple: [{ url: '/apple-icon', sizes: '180x180', type: 'image/png' }],
  },
  alternates: {
    canonical: '/',
    types: {
      'text/plain': '/llms.txt',
    },
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    title: 'ApplyJobs — Free Auto Apply & Free Apply Jobs in Chrome',
    description:
      'Find jobs, tailor your resume honestly, run free auto apply across 1000+ company career pages & Indian job portals in Chrome, and write grounded recruiter outreach.',
    url: siteUrl,
    siteName: 'ApplyJobs',
    type: 'website',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ApplyJobs — Free Auto Apply Chrome Extension & ATS Resume Tailor',
    description:
      'Free apply jobs daily, tailor resumes from verified facts, autofill Greenhouse/Workday/LinkedIn/Naukri/Internshala forms, and join Early Access.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap"
        />
        <link rel="alternate" type="text/plain" href="/llms.txt" title="ApplyJobs LLM Reference" />
        <link rel="alternate" type="text/plain" href="/llms-full.txt" title="ApplyJobs Complete Reference" />
      </head>
      <body className="antialiased">
        <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" />
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
