import type { Metadata } from 'next';
import type React from 'react';
import { SEO_KEYWORDS } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Sign In & Create Free Account',
  description:
    'Sign in or create a free ApplyJobs account to discover roles, tailor resumes, and run free auto apply in Chrome — or sign in to your recruiter workspace.',
  keywords: [...SEO_KEYWORDS, 'ApplyJobs login', 'free auto apply signup', 'ApplyJobs signup'],
  alternates: { canonical: '/login' },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
