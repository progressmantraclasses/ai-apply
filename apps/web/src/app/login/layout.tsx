import type React from 'react';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'Sign In or Create a Free Account',
  description: 'Sign in to JobSpirit or create a free account to find jobs, tailor your resume and autofill applications in Chrome. Recruiters can sign in here too.',
  path: '/login',
});

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
