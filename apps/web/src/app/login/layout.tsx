import type { Metadata } from 'next';
import type React from 'react';
import { SEO_KEYWORDS } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Early Access Waitlist & Sign In',
  description:
    'Join the ApplyPilot Early Access waitlist (going live in a few days) or sign in to your candidate or recruiter workspace.',
  keywords: [...SEO_KEYWORDS, 'ApplyPilot early access', 'ApplyPilot waitlist', 'ApplyPilot login'],
  alternates: { canonical: '/login' },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
