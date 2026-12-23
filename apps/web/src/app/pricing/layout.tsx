import type { Metadata } from 'next';
import type React from 'react';
import { SEO_KEYWORDS } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Pricing & Student Plans — Free Auto Apply (₹0), Starter ₹49/mo, Pro ₹199/mo, Max ₹299/mo',
  description:
    'Transparent Indian Rupee pricing for ApplyJobs: Free apply jobs & free auto apply daily plan (1 tailored resume job, 2 AI emails & 2 LinkedIn messages/day), Student Starter ₹49/month or ₹129 for 3 months, Pro ₹199/month, Max ₹299/month.',
  keywords: [
    ...SEO_KEYWORDS,
    'ApplyJobs pricing',
    'free auto apply pricing',
    '49 rupees AI job assistant',
    'student placement pass India',
  ],
  alternates: { canonical: '/pricing' },
};

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
