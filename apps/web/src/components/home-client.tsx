'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LandingPage } from '@/components/landing/landing-page';
import { useAuth } from '@/components/providers';
import { getStoredTokens } from '@/lib/api';

/**
 * Signed-out visitors and search/AI crawlers receive the full landing page SSR HTML.
 * Signed-in users automatically jump to their workspace.
 */
export function HomeClient() {
  const router = useRouter();
  const { user, isLoading } = useAuth();
  const [hasToken, setHasToken] = useState(false);

  useEffect(() => {
    setHasToken(Boolean(getStoredTokens().accessToken));
  }, []);

  useEffect(() => {
    if (!isLoading && user) {
      router.replace(user.role === 'RECRUITER' ? '/recruiter' : '/dashboard');
    }
  }, [isLoading, user, router]);

  if (user || (hasToken && isLoading)) {
    return <div className="min-h-screen bg-background" aria-busy="true" />;
  }

  return <LandingPage />;
}
