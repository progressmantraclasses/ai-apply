import React from 'react';
import Link from 'next/link';
import { BrandMark } from '@/components/brand-logo';

/** Header for public pages other than the landing page, which has its own section menu. */
export function SiteHeader() {
  return (
    <header className="lp-header">
      <div className="lp-wrap lp-header-in">
        <Link href="/" className="lp-brand lp-display" aria-label="JobSpirit home">
          <BrandMark size={30} />
          JobSpirit
        </Link>
        <nav className="lp-nav" aria-label="Main">
          <Link href="/features">Features</Link>
          <Link href="/pricing">Pricing</Link>
        </nav>
        <div className="lp-actions">
          <Link href="/login" className="lp-btn lp-btn-ghost lp-btn-sm lp-hide-sm">
            Sign in
          </Link>
          <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-sm">
            Start free
          </Link>
        </div>
      </div>
    </header>
  );
}
