import type { Metadata } from 'next';
import Script from 'next/script';
import { Providers } from '@/components/providers';
import { SEO_KEYWORDS, getSiteUrl } from '@/lib/seo';
import './globals.css';

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'ApplyPilot — AI Resume Tailor, Chrome Job Autofill & ATS Assistant',
    template: '%s | ApplyPilot',
  },
  description:
    'ApplyPilot finds jobs and startup boards, tailors your resume to each role without inventing experience, autofills 55+ career sites in Chrome, writes grounded cover letters and recruiter emails, and offers a ₹0 daily free tier plus ₹49/mo student pricing.',
  applicationName: 'ApplyPilot',
  keywords: SEO_KEYWORDS,
  authors: [{ name: 'ApplyPilot', url: siteUrl }],
  creator: 'ApplyPilot',
  publisher: 'ApplyPilot',
  category: 'Careers & Productivity Software',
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
    title: 'ApplyPilot — Stop retyping yourself into every application',
    description:
      'Find jobs, tailor your resume honestly, autofill applications across 55+ ATS & Indian job portals in Chrome, and write grounded recruiter outreach.',
    url: siteUrl,
    siteName: 'ApplyPilot',
    type: 'website',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ApplyPilot — AI Job Autofill Chrome Extension & ATS Resume Tailor',
    description:
      'Tailor resumes from verified facts, autofill Greenhouse/Workday/LinkedIn/Naukri/Internshala forms, and join Early Access.',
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
        <link rel="alternate" type="text/plain" href="/llms.txt" title="ApplyPilot LLM Reference" />
        <link rel="alternate" type="text/plain" href="/llms-full.txt" title="ApplyPilot Complete Reference" />
      </head>
      <body className="antialiased">
        <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" />
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
