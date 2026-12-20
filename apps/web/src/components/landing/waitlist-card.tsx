'use client';

import React, { useState } from 'react';
import {
  FREE_DAILY_EMAIL_CHECK_LIMIT,
  FREE_DAILY_TAILOR_LIMIT,
  PRICING_CATALOG,
} from '@applypilot/config';

const FORMSPREE_ENDPOINT = 'https://formspree.io/f/maejbjqa';

type FeedbackTopic = 'FEATURE_REQUEST' | 'PRICING' | 'BUG_REPORT' | 'GENERAL';

const TOPIC_LABELS: Record<FeedbackTopic, string> = {
  FEATURE_REQUEST: 'Feature request',
  PRICING: 'Pricing feedback',
  BUG_REPORT: 'Bug report',
  GENERAL: 'General feedback',
};

interface SubmittedState {
  email: string;
  topic: string;
  message: string;
}

interface FeedbackCardProps {
  source?: 'landing' | 'app';
  compactHeader?: boolean;
}

export function WaitlistPricingAndForm({
  source = 'landing',
  compactHeader = false,
}: FeedbackCardProps) {
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState<FeedbackTopic>('GENERAL');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedState | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const response = await fetch(FORMSPREE_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: email.trim(),
          topic: TOPIC_LABELS[topic],
          message: message.trim(),
          source,
          _subject: `ApplyJobs Feedback (${TOPIC_LABELS[topic]})`,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        errors?: Array<{ message?: string }>;
      };

      if (!response.ok || payload.ok === false) {
        const msg =
          payload.errors?.map((item) => item.message).filter(Boolean).join(', ') ||
          'Unable to send feedback right now. Please try again.';
        throw new Error(msg);
      }

      setSubmitted({
        email: email.trim(),
        topic: TOPIC_LABELS[topic],
        message: message.trim(),
      });
      setMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send your feedback.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      {!compactHeader && (
        <>
          <span className="lp-pill">
            <i aria-hidden /> Feedback
          </span>
          <h2 className="lp-h2 lp-display" style={{ marginTop: 18 }}>
            Help us make ApplyJobs better.
          </h2>
          <p className="lp-sub">
            Share a bug, feature idea, or pricing thought in 10 seconds — every message goes straight to our team.
          </p>
        </>
      )}

      <div className="lp-waitlist-grid">
        {/* Left: Compact Pricing at a glance */}
        <div className="lp-tier-mini-list" aria-label="Plans at a glance">
          <div className="lp-tier-mini">
            <div>
              <strong>Free Daily</strong>
              <span>5 free autofills, {FREE_DAILY_TAILOR_LIMIT} tailored job/day (3 regens) &amp; {FREE_DAILY_EMAIL_CHECK_LIMIT} email checks/day</span>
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
        </div>

        {/* Right: Minimal Feedback Form (Formspree) */}
        <div className="lp-waitlist-card">
          {submitted ? (
            <div style={{ display: 'grid', gap: 14 }}>
              <span className="lp-src is-go" style={{ justifySelf: 'start', fontSize: 13, padding: '4px 12px' }}>
                Feedback received
              </span>
              <h3 className="lp-display" style={{ fontSize: 24, fontWeight: 700 }}>
                Thanks for your feedback!
              </h3>
              <p style={{ color: 'var(--lp-muted)', fontSize: 15 }}>
                We&apos;ve received your note and will reply if needed.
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
                  <strong>{submitted.email}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--lp-faint)' }}>Topic: </span>
                  <strong>{submitted.topic}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--lp-faint)' }}>Message: </span>
                  <span>{submitted.message}</span>
                </div>
              </div>
              <button
                type="button"
                className="lp-btn lp-btn-ghost lp-btn-sm"
                style={{ justifySelf: 'start' }}
                onClick={() => setSubmitted(null)}
              >
                Send more feedback
              </button>
            </div>
          ) : (
            <form
              action={FORMSPREE_ENDPOINT}
              method="POST"
              onSubmit={handleSubmit}
              className="lp-form-grid"
            >
              <input type="hidden" name="source" value={source} />
              <input type="hidden" name="_subject" value={`ApplyJobs Feedback (${TOPIC_LABELS[topic]})`} />

              <div>
                <h3 className="lp-display" style={{ fontSize: 22, fontWeight: 700 }}>
                  Send Feedback
                </h3>
                <p style={{ fontSize: 14, color: 'var(--lp-muted)', marginTop: 4 }}>
                  Only the essentials — email, topic, and your message.
                </p>
              </div>

              <div className="lp-form-two">
                <div>
                  <label htmlFor={`fb-email-${source}`} className="lp-form-label">
                    Email *
                  </label>
                  <input
                    id={`fb-email-${source}`}
                    name="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="lp-input"
                  />
                </div>
                <div>
                  <label htmlFor={`fb-topic-${source}`} className="lp-form-label">
                    Topic
                  </label>
                  <select
                    id={`fb-topic-${source}`}
                    name="topic"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value as FeedbackTopic)}
                    className="lp-select"
                  >
                    <option value="GENERAL">{TOPIC_LABELS.GENERAL}</option>
                    <option value="FEATURE_REQUEST">{TOPIC_LABELS.FEATURE_REQUEST}</option>
                    <option value="PRICING">{TOPIC_LABELS.PRICING}</option>
                    <option value="BUG_REPORT">{TOPIC_LABELS.BUG_REPORT}</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor={`fb-message-${source}`} className="lp-form-label">
                  Your feedback *
                </label>
                <textarea
                  id={`fb-message-${source}`}
                  name="message"
                  required
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Tell us what you liked, what broke, or what you'd like to see next..."
                  className="lp-input"
                  style={{ height: 'auto', padding: '10px 12px', resize: 'vertical' }}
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
                {submitting ? 'Sending…' : 'Send feedback'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
