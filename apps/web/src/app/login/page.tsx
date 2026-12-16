'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Bricolage_Grotesque, IBM_Plex_Mono, IBM_Plex_Sans } from 'next/font/google';
import { ArrowLeft, Moon, Sun } from 'lucide-react';
import { AuthScreen } from '@/components/auth-screen';
import { WaitlistPricingAndForm } from '@/components/landing/waitlist-card';
import '@/components/landing/landing.css';
import { useAuth, useTheme } from '@/components/providers';
import { Skeleton } from '@/components/ui';

const display = Bricolage_Grotesque({ subsets: ['latin'], variable: '--lp-display', display: 'swap' });
const body = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--lp-body', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--lp-mono', display: 'swap' });

function LoginContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, isLoading } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [showDirectAuth, setShowDirectAuth] = useState(false);

  const fromLanding = params.get('from') === 'landing';
  const planParam = params.get('plan');
  const initialMode = params.get('mode') === 'signup' ? 'register' : 'login';

  // Already signed in: go straight to the product.
  useEffect(() => {
    if (!isLoading && user) router.replace(user.role === 'RECRUITER' ? '/recruiter' : '/dashboard');
  }, [isLoading, user, router]);

  if (isLoading || user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-8">
        <Skeleton className="h-40 w-full max-w-md" />
      </div>
    );
  }

  if (fromLanding && !showDirectAuth) {
    return (
      <div className={`lp ${display.variable} ${body.variable} ${mono.variable}`}>
        <header className="lp-header">
          <div className="lp-wrap lp-header-in">
            <Link href="/" className="lp-brand lp-display">
              <span className="lp-mark">AP</span>
              ApplyPilot
            </Link>
            <div className="lp-actions">
              <button
                type="button"
                className="lp-icon-btn"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
              </button>
              <Link href="/" className="lp-btn lp-btn-ghost lp-btn-sm">
                <ArrowLeft size={15} />
                Back
              </Link>
            </div>
          </div>
        </header>

        <main className="lp-section" style={{ borderBottom: 0 }}>
          <div className="lp-wrap">
            <span className="lp-pill">
              <i aria-hidden /> Currently we are going live in a few days · Join the waitlist
            </span>
            <h1 className="lp-h1 lp-display" style={{ maxWidth: '22ch', marginTop: 18 }}>
              We are going live in a few days.
            </h1>
            <p className="lp-lead" style={{ marginTop: 18 }}>
              Until launch, join the waitlist below so we can unlock your account first and keep our ₹0 daily tier and ₹49/mo student plan aligned to what you need.
            </p>

            <WaitlistPricingAndForm
              source="login_waitlist"
              initialPlan={planParam}
              compactHeader
            />

            <div
              style={{
                marginTop: 28,
                paddingTop: 20,
                borderTop: '1px solid var(--lp-line)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                fontSize: 14,
                color: 'var(--lp-muted)',
              }}
            >
              <span>Already have early access or a recruiter account?</span>
              <button
                type="button"
                onClick={() => setShowDirectAuth(true)}
                className="lp-btn lp-btn-ghost lp-btn-sm"
              >
                {initialMode === 'register' ? 'Sign up / Sign in directly' : 'Sign in to account'}
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return <AuthScreen initialMode={initialMode} />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  );
}
