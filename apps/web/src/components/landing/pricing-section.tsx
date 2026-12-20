'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  FREE_DAILY_EMAIL_CHECK_LIMIT,
  FREE_DAILY_TAILOR_LIMIT,
  PRICING_CATALOG,
} from '@applypilot/config';
import type { BillingCycle, PlanCode, PricingTierDto, SubscriptionDto } from '@applypilot/shared-types';
import { FREE_FEATURES } from './landing-data';

type Cycle = 'MONTHLY' | 'THREE_MONTH' | 'YEARLY';

const CYCLES: Array<{ id: Cycle; label: string; apiCycle: BillingCycle; unit: string }> = [
  { id: 'MONTHLY', label: 'Monthly', apiCycle: 'MONTHLY', unit: 'a month' },
  { id: 'THREE_MONTH', label: '3-month pass', apiCycle: 'THREE_MONTH_PASS', unit: 'for 3 months' },
  { id: 'YEARLY', label: 'Yearly', apiCycle: 'YEARLY', unit: 'a year' },
];

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

interface PricingShowcaseProps {
  /** Shared between public landing page ('marketing') and authenticated billing ('checkout'). */
  mode?: 'marketing' | 'checkout';
  plans?: PricingTierDto[];
  loading?: boolean;
  activeSubscription?: SubscriptionDto | null;
  processingKey?: string | null;
  onSelectPlan?: (planCode: Exclude<PlanCode, 'FREE'>, billingCycle: BillingCycle) => void;
}

export function PricingShowcase({
  mode = 'marketing',
  plans,
  loading = false,
  activeSubscription = null,
  processingKey = null,
  onSelectPlan,
}: PricingShowcaseProps) {
  const [cycle, setCycle] = useState<Cycle>('MONTHLY');
  const catalog = plans && plans.length > 0 ? plans : PRICING_CATALOG;
  const currentCycle = CYCLES.find((c) => c.id === cycle) ?? CYCLES[0];

  const priceOf = (t: PricingTierDto) =>
    cycle === 'MONTHLY'
      ? t.monthlyInr
      : cycle === 'THREE_MONTH'
        ? t.threeMonthPassInr
        : t.yearlyInr;

  const saving = (t: PricingTierDto) => {
    if (cycle === 'THREE_MONTH') return Math.max(0, t.monthlyInr * 3 - t.threeMonthPassInr);
    if (cycle === 'YEARLY') return Math.max(0, t.monthlyInr * 12 - t.yearlyInr);
    return 0;
  };

  return (
    <>
      <h2 className="lp-h2 lp-display">Start free. Upgrade when you apply at volume.</h2>
      <p className="lp-sub">Prices are in Indian rupees. Pick the billing that suits you.</p>
      <div className="lp-cycle" role="group" aria-label="Billing period">
        {CYCLES.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={cycle === c.id}
            onClick={() => setCycle(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="lp-plans">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="lp-plan animate-pulse"
              style={{ minHeight: 420, opacity: 0.65 }}
            />
          ))}
        </div>
      ) : (
        <div className="lp-plans">
          <div className="lp-plan">
            <h3 className="lp-display">
              Free
              {mode === 'checkout' && !activeSubscription && (
                <span className="lp-pop-badge">Current plan</span>
              )}
            </h3>
            <div className="lp-plan-price">{inr(0)}</div>
            <div className="lp-plan-save" aria-hidden />
            <p className="lp-plan-tag">Every feature, with two daily limits.</p>
            {mode === 'marketing' ? (
              <Link href="/login?mode=signup&plan=FREE_DAILY" className="lp-btn lp-btn-ghost lp-btn-block">
                Start free
              </Link>
            ) : (
              <button
                type="button"
                disabled
                className="lp-btn lp-btn-ghost lp-btn-block"
                style={{ opacity: !activeSubscription ? 0.9 : 0.55, cursor: 'default' }}
              >
                {!activeSubscription ? 'Current plan' : 'Included baseline'}
              </button>
            )}
            <hr />
            <ul>
              {FREE_FEATURES.map((f) => (
                <li key={f.text}>{f.text}</li>
              ))}
              <li className="is-limit">5 free autofills (unlimited with BYOK API key)</li>
              <li className="is-limit">{FREE_DAILY_TAILOR_LIMIT} tailored resume job a day (3 regens/job)</li>
              <li className="is-limit">{FREE_DAILY_EMAIL_CHECK_LIMIT} email checks a day</li>
            </ul>
          </div>

          {catalog.map((p) => {
            const save = saving(p);
            const isCurrent =
              mode === 'checkout' &&
              activeSubscription?.planCode === p.planCode &&
              activeSubscription?.billingCycle === currentCycle.apiCycle;
            const btnKey = `${p.planCode}_${currentCycle.apiCycle}`;

            return (
              <div className={`lp-plan${p.popular || isCurrent ? ' is-pop' : ''}`} key={p.planCode}>
                <h3 className="lp-display">
                  {p.name}
                  {isCurrent ? (
                    <span className="lp-pop-badge">Active</span>
                  ) : p.popular ? (
                    <span className="lp-pop-badge">Most chosen</span>
                  ) : null}
                </h3>
                <div className="lp-plan-price">
                  {inr(priceOf(p))}
                  <small>{currentCycle.unit}</small>
                </div>
                <div className="lp-plan-save">{save > 0 ? `You save ${inr(save)}` : ''}</div>
                <p className="lp-plan-tag">{p.tagline}</p>
                {mode === 'marketing' ? (
                  <Link
                    href={`/login?mode=signup&plan=${p.planCode}`}
                    className={`lp-btn lp-btn-block ${p.popular ? 'lp-btn-primary' : 'lp-btn-ghost'}`}
                  >
                    Choose {p.name}
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(processingKey) || isCurrent}
                    onClick={() => onSelectPlan?.(p.planCode, currentCycle.apiCycle)}
                    className={`lp-btn lp-btn-block ${p.popular || isCurrent ? 'lp-btn-primary' : 'lp-btn-ghost'}`}
                    style={
                      isCurrent || processingKey
                        ? { opacity: 0.72, cursor: isCurrent ? 'default' : 'wait' }
                        : undefined
                    }
                  >
                    {processingKey === btnKey
                      ? 'Starting checkout…'
                      : isCurrent
                        ? 'Current active plan'
                        : `Choose ${p.name}`}
                  </button>
                )}
                <hr />
                <ul>
                  {p.features.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      <p className="lp-price-note">
        Pro and Max remove the daily limits on tailored resumes and email checks.
        {mode === 'marketing'
          ? ' You can compare plans and pay inside the app after you sign up.'
          : ' Pick Monthly, 3-month pass, or Yearly and complete checkout cleanly with Razorpay.'}
      </p>
    </>
  );
}
