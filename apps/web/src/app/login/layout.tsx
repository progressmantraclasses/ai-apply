import type { Metadata } from 'next';
import type React from 'react';
import { SEO_KEYWORDS } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Early Access Waitlist (Free Auto Apply) & Sign In',
  description:
    'Join the ApplyJobs Early Access waitlist for free apply jobs and free auto apply in Chrome (going live in a few days), or sign in to your candidate or recruiter workspace.',
  keywords: [...SEO_KEYWORDS, 'ApplyJobs early access', 'ApplyJobs waitlist', 'free auto apply signup', 'ApplyJobs login'],
  alternates: { canonical: '/login' },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
