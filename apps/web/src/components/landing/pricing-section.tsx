'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PRICING_CATALOG, planLimits } from '@applypilot/config';
import type { BillingCycle, PlanCode, PricingTierDto, SubscriptionDto } from '@applypilot/shared-types';
import { FREE_FEATURES } from './landing-data';

type Cycle = 'MONTHLY' | 'THREE_MONTH' | 'YEARLY';

const CYCLES: Array<{ id: Cycle; label: string; apiCycle: BillingCycle; unit: string; months: number }> = [
  { id: 'MONTHLY', label: 'Monthly', apiCycle: 'MONTHLY', unit: 'a month', months: 1 },
  { id: 'THREE_MONTH', label: '3-month pass', apiCycle: 'THREE_MONTH_PASS', unit: 'for 3 months', months: 3 },
  { id: 'YEARLY', label: 'Yearly', apiCycle: 'YEARLY', unit: 'a year', months: 12 },
];

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** What the plan allows, read from the same table the API enforces. */
function Limits({ plan }: { plan: PlanCode }) {
  const l = planLimits(plan, plan === 'PRO');
  const rows: Array<[string, number | null, string]> = [
    ['Autofills', l.autofills, l.autofillPeriod === 'day' ? 'a day' : 'in total'],
    ['Tailored resumes', l.tailoredResumesPerDay, 'a day'],
    ['AI emails', l.aiEmailsPerDay, 'a day'],
    ['LinkedIn messages', l.linkedinMessagesPerDay, 'a day'],
    ['Email checks', l.emailChecksPerDay, 'a day'],
  ];
  return (
    <dl className="lp-plan-limits">
      <div>
        <dt>Your own AI key</dt>
        <dd>{plan === 'PRO' ? 'Needed' : 'Not needed'}</dd>
      </div>
      {rows.map(([name, limit, unit]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd className={limit === null ? 'is-free' : undefined}>{limit === null ? 'Unlimited' : limit === 0 ? 'Not included' : `${limit} ${unit}`}</dd>
        </div>
      ))}
    </dl>
  );
}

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
  const grid = useRef<HTMLDivElement>(null);

  // Touch screens have no hover, so there the card in the middle of the screen grows while scrolling.
  useEffect(() => {
    if (loading || !grid.current || !window.matchMedia('(hover: none)').matches) return;
    const io = new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle('is-near', e.isIntersecting)), {
      rootMargin: '-50% 0px -50% 0px',
    });
    grid.current.querySelectorAll('.lp-plan').forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, [loading, plans]);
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
        <div className="lp-plans" ref={grid}>
          <div className="lp-plan">
            <h3 className="lp-display">
              Free
              {mode === 'checkout' && !activeSubscription && (
                <span className="lp-pop-badge">Current plan</span>
              )}
            </h3>
            <div className="lp-plan-price">{inr(0)}</div>
            {cycle !== 'MONTHLY' && <div className="lp-plan-save" aria-hidden />}
            <p className="lp-plan-tag">Try it, with small limits</p>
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
            <Limits plan="FREE" />
            <ul>
              {FREE_FEATURES.map((f) => (
                <li key={f}>{f}</li>
              ))}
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
                {cycle !== 'MONTHLY' && <div className="lp-plan-save">{save > 0 ? `${inr(Math.round(priceOf(p) / currentCycle.months))} a month, saves ${inr(save)}` : ''}</div>}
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
                {p.planCode === 'MAX' && (
                  <p className="lp-plan-key">
                    <strong>Everything unlimited</strong>
                    with your own AI key
                  </p>
                )}
                <Limits plan={p.planCode} />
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
        With your own AI key, autofills are unlimited on every plan. On Max, everything is.
        {mode === 'marketing' ? ' You pay inside the app, after you sign up.' : ' Payment is by Razorpay.'}
      </p>
    </>
  );
}
