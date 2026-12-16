'use client';

import React, { useEffect, useState } from 'react';
import {
  FREE_DAILY_EMAIL_CHECK_LIMIT,
  FREE_DAILY_TAILOR_LIMIT,
  PRICING_CATALOG,
} from '@applypilot/config';
import { apiFetch } from '@/lib/api';

export type WaitlistPlanOption = 'FREE_DAILY' | 'STARTER_49' | 'PRO_199' | 'MAX_299';
export type WaitlistWillingnessOption =
  | 'FREE_DAILY_ONLY'
  | 'STUDENT_49_MONTH'
  | 'STUDENT_129_3M'
  | 'PRO_199_MONTH'
  | 'MAX_299_MONTH';

interface WaitlistResponse {
  joined: boolean;
  totalCount: number;
  message: string;
  entry: {
    email: string;
    preferredPlan: string;
    willingnessToPay: string;
  };
}

interface WaitlistCardProps {
  source?: 'landing' | 'login_waitlist';
  initialPlan?: string | null;
  compactHeader?: boolean;
}

const PLAN_LABELS: Record<WaitlistPlanOption, string> = {
  FREE_DAILY: `Free Daily (₹0 — ${FREE_DAILY_TAILOR_LIMIT} resumes & ${FREE_DAILY_EMAIL_CHECK_LIMIT} email checks/day)`,
  STARTER_49: 'Student / Starter (₹49/mo or ₹129 for 3 months — cheapest tier)',
  PRO_199: 'Pro (₹199/mo or ₹499 for 3 months — unlimited AI & queue)',
  MAX_299: 'Max (₹299/mo or ₹749 for 3 months — priority worker & auto-sync)',
};

function mapInitialPlan(raw?: string | null): WaitlistPlanOption {
  const up = (raw || '').toUpperCase();
  if (up.includes('STARTER')) return 'STARTER_49';
  if (up.includes('PRO')) return 'PRO_199';
  if (up.includes('MAX')) return 'MAX_299';
  return 'STARTER_49';
}

function defaultWillingnessForPlan(plan: WaitlistPlanOption): WaitlistWillingnessOption {
  if (plan === 'FREE_DAILY') return 'FREE_DAILY_ONLY';
  if (plan === 'STARTER_49') return 'STUDENT_49_MONTH';
  if (plan === 'PRO_199') return 'PRO_199_MONTH';
  return 'MAX_299_MONTH';
}

export function WaitlistPricingAndForm({
  source = 'landing',
  initialPlan,
  compactHeader = false,
}: WaitlistCardProps) {
  const startingPlan = mapInitialPlan(initialPlan);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [roleStatus, setRoleStatus] = useState<'STUDENT' | 'FRESHER' | 'PROFESSIONAL' | 'RECRUITER'>('STUDENT');
  const [preferredPlan, setPreferredPlan] = useState<WaitlistPlanOption>(startingPlan);
  const [willingnessToPay, setWillingnessToPay] = useState<WaitlistWillingnessOption>(
    defaultWillingnessForPlan(startingPlan),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinedResult, setJoinedResult] = useState<WaitlistResponse | null>(null);
  const [waitlistCount, setWaitlistCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    apiFetch<{ count: number }>('/waitlist/stats', { skipAuth: true })
      .then((res) => {
        if (alive && typeof res?.count === 'number') setWaitlistCount(res.count);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<WaitlistResponse>('/waitlist', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email: email.trim(),
          name: name.trim() || undefined,
          roleStatus,
          preferredPlan,
          willingnessToPay,
          source,
        }),
      });
      setJoinedResult(res);
      setWaitlistCount(res.totalCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save your waitlist entry.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      {!compactHeader && (
        <>
          <span className="lp-pill">
            <i aria-hidden /> Launching in a few days · Student-first pricing
          </span>
          <h2 className="lp-h2 lp-display" style={{ marginTop: 18 }}>
            Going live in a few days. Join the waitlist.
          </h2>
          <p className="lp-sub">
            Pick your plan preference below — whether you only want our Free daily limits or the ₹49/mo student pack. Your answer helps us keep student pricing affordable at launch.
          </p>
        </>
      )}

      <div className="lp-waitlist-grid">
        {/* Left: Transparent Pricing & Free / Student Tiers */}
        <div className="lp-tier-mini-list" aria-label="Launch plans at a glance">
          <div className="lp-tier-mini">
            <div>
              <strong>Free Daily</strong>
              <span>{FREE_DAILY_TAILOR_LIMIT} tailored resumes &amp; {FREE_DAILY_EMAIL_CHECK_LIMIT} email checks/day</span>
            </div>
            <b>₹0</b>
          </div>

          {PRICING_CATALOG.map((tier) => (
            <div
              key={tier.planCode}
              className={`lp-tier-mini${tier.planCode === 'STARTER' ? ' is-student' : ''}`}
            >
              <div>
                <strong>
                  {tier.name}
                  {tier.planCode === 'STARTER' ? ' · Cheapest for students' : tier.popular ? ' · Most chosen' : ''}
                </strong>
                <span>
                  ₹{tier.threeMonthPassInr} for 3-month pass · ₹{tier.yearlyInr}/yr
                </span>
              </div>
              <b>₹{tier.monthlyInr}/mo</b>
            </div>
          ))}

          {waitlistCount !== null && waitlistCount > 0 && (
            <p style={{ fontSize: 13.5, color: 'var(--lp-muted)', marginTop: 4 }}>
              {waitlistCount.toLocaleString('en-IN')} {waitlistCount === 1 ? 'person' : 'people'} already on the waitlist.
            </p>
          )}
        </div>

        {/* Right: Simple Join the Waitlist + Willingness Form */}
        <div className="lp-waitlist-card">
          {joinedResult ? (
            <div style={{ display: 'grid', gap: 14 }}>
              <span className="lp-src is-go" style={{ justifySelf: 'start', fontSize: 13, padding: '4px 12px' }}>
                Waitlist confirmed
              </span>
              <h3 className="lp-display" style={{ fontSize: 24, fontWeight: 700 }}>
                You&apos;re on the list!
              </h3>
              <p style={{ color: 'var(--lp-muted)', fontSize: 15 }}>
                {joinedResult.message}
              </p>
              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  border: '1px solid var(--lp-line)',
                  background: 'var(--lp-bg)',
                  fontSize: 13.5,
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div>
                  <span style={{ color: 'var(--lp-faint)' }}>Email: </span>
                  <strong>{joinedResult.entry.email}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--lp-faint)' }}>Selected tier: </span>
                  <strong>{joinedResult.entry.preferredPlan.replace(/_/g, ' ')}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--lp-faint)' }}>Willingness saved: </span>
                  <strong>{joinedResult.entry.willingnessToPay.replace(/_/g, ' ')}</strong>
                </div>
              </div>
              <button
                type="button"
                className="lp-btn lp-btn-ghost lp-btn-sm"
                style={{ justifySelf: 'start' }}
                onClick={() => setJoinedResult(null)}
              >
                Update email or preference
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="lp-form-grid">
              <div>
                <h3 className="lp-display" style={{ fontSize: 22, fontWeight: 700 }}>
                  Join the Waitlist
                </h3>
                <p style={{ fontSize: 14, color: 'var(--lp-muted)', marginTop: 4 }}>
                  Currently we&apos;re going live in a few days — reserve your early-access spot in 10 seconds.
                </p>
              </div>

              <div className="lp-form-two">
                <div>
                  <label htmlFor={`wl-email-${source}`} className="lp-form-label">
                    Email address *
                  </label>
                  <input
                    id={`wl-email-${source}`}
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@college.edu or gmail.com"
                    className="lp-input"
                  />
                </div>
                <div>
                  <label htmlFor={`wl-role-${source}`} className="lp-form-label">
                    You are a
                  </label>
                  <select
                    id={`wl-role-${source}`}
                    value={roleStatus}
                    onChange={(e) => setRoleStatus(e.target.value as typeof roleStatus)}
                    className="lp-select"
                  >
                    <option value="STUDENT">Student / Internship Seeker</option>
                    <option value="FRESHER">Fresher / Final-Year Grad</option>
                    <option value="PROFESSIONAL">Working Professional</option>
                    <option value="RECRUITER">Startup / Company Recruiter</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor={`wl-plan-${source}`} className="lp-form-label">
                  Which plan would you use?
                </label>
                <select
                  id={`wl-plan-${source}`}
                  value={preferredPlan}
                  onChange={(e) => {
                    const next = e.target.value as WaitlistPlanOption;
                    setPreferredPlan(next);
                  }}
                  className="lp-select"
                >
                  <option value="FREE_DAILY">{PLAN_LABELS.FREE_DAILY}</option>
                  <option value="STARTER_49">{PLAN_LABELS.STARTER_49}</option>
                  <option value="PRO_199">{PLAN_LABELS.PRO_199}</option>
                  <option value="MAX_299">{PLAN_LABELS.MAX_299}</option>
                </select>
              </div>

              <div>
                <label htmlFor={`wl-pay-${source}`} className="lp-form-label">
                  Willingness to pay (helps us lock student pricing)
                </label>
                <select
                  id={`wl-pay-${source}`}
                  value={willingnessToPay}
                  onChange={(e) => setWillingnessToPay(e.target.value as WaitlistWillingnessOption)}
                  className="lp-select"
                >
                  <option value="FREE_DAILY_ONLY">
                    Free daily only (₹0 — 5 tailored resumes + 10 email checks/day is enough)
                  </option>
                  <option value="STUDENT_49_MONTH">
                    Happy to pay ₹49/mo (cheapest student plan)
                  </option>
                  <option value="STUDENT_129_3M">
                    Prefer ₹129 one-time for 3 months (placement season pass)
                  </option>
                  <option value="PRO_199_MONTH">
                    Happy to pay ₹199/mo for Pro (unlimited AI &amp; multi-step ATS)
                  </option>
                  <option value="MAX_299_MONTH">
                    Happy to pay ₹299/mo for Max (priority queue &amp; board sync)
                  </option>
                </select>
              </div>

              <div>
                <label htmlFor={`wl-name-${source}`} className="lp-form-label">
                  Your name (optional)
                </label>
                <input
                  id={`wl-name-${source}`}
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Optional"
                  className="lp-input"
                />
              </div>

              {error && (
                <p style={{ fontSize: 13.5, color: 'var(--lp-bad)', fontWeight: 500 }}>{error}</p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="lp-btn lp-btn-primary lp-btn-block"
              >
                {submitting ? 'Joining waitlist…' : 'Join the Waitlist'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
