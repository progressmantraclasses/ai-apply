import React from 'react';
import { PricingShowcase } from './pricing-section';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';
import './landing.css';
import './landing-motion.css';

/** /pricing for people who are not signed in. */
export function PublicPricing() {
  return (
    <div className="lp">
      <SiteHeader />
      <main className="lp-section">
        <div className="lp-wrap">
          <h1 className="lp-h1 lp-display" style={{ marginBottom: 40 }}>
            JobSpirit pricing
          </h1>
          <PricingShowcase mode="marketing" />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
