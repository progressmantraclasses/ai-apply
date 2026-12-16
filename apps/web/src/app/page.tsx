'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LandingPage } from '@/components/landing/landing-page';
import { useAuth } from '@/components/providers';
import { getStoredTokens } from '@/lib/api';

/**
 * Public home. Signed-out visitors see the landing page (it is server-rendered, so it is fast and indexable).
 * Signed-in users go straight to their dashboard, recruiters to the recruiter portal.
 */
export default function HomePage() {
  const router = useRouter();
  const { user, isLoading } = useAuth();
  const [hasToken, setHasToken] = useState(false);

  useEffect(() => {
    setHasToken(Boolean(getStoredTokens().accessToken));
  }, []);

  useEffect(() => {
    if (!isLoading && user) router.replace(user.role === 'RECRUITER' ? '/recruiter' : '/dashboard');
  }, [isLoading, user, router]);

  // A stored session is being checked, or we are redirecting: show nothing instead of flashing the landing page.
  if (user || (hasToken && isLoading)) return <div className="min-h-screen bg-background" aria-busy="true" />;
  return <LandingPage />;
}
