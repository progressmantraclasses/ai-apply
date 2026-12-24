import type React from 'react';
import { PRICING_CATALOG } from '@applypilot/config';
import { pageMetadata } from '@/lib/seo';

const prices = PRICING_CATALOG.map((p) => `${p.name} ₹${p.monthlyInr}`).join(', ');

export const metadata = pageMetadata({
  title: `Pricing: Free Plan, Paid From ₹${PRICING_CATALOG[0].monthlyInr} a Month`,
  description: `JobSpirit pricing in rupees. Start free at ₹0, or upgrade: ${prices} a month. Compare autofills, resumes and emails.`,
  path: '/pricing',
});

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
