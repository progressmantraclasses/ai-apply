'use client';

import { useEffect, useState } from 'react';
import { Bricolage_Grotesque, IBM_Plex_Sans } from 'next/font/google';
import { Crown, ShieldCheck } from 'lucide-react';
import { FREE_DAILY_EMAIL_CHECK_LIMIT, FREE_DAILY_TAILOR_LIMIT, PRICING_CATALOG } from '@applypilot/config';
import type {
  BillingCycle,
  PaymentTransactionDto,
  PlanCode,
  PricingTierDto,
  SubscriptionDto,
} from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { FREE_FEATURES } from '@/components/landing/landing-data';
import '@/components/landing/landing.css';
import { useAuth } from '@/components/providers';
import { Badge, Button, Card } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';

const display = Bricolage_Grotesque({ subsets: ['latin'], variable: '--lp-display', display: 'swap' });
const body = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--lp-body', display: 'swap' });

interface PlansResponse {
  currency: 'INR';
  plans: PricingTierDto[];
  gateway: 'RAZORPAY' | 'SANDBOX';
  razorpayKeyId: string | null;
  testMode: boolean;
}

interface BillingStatusResponse {
  activeSubscription: SubscriptionDto | null;
  subscriptions: SubscriptionDto[];
  payments: PaymentTransactionDto[];
}

interface OrderCreatedResponse {
  transactionId: string;
  gateway: 'RAZORPAY' | 'SANDBOX';
  razorpayKeyId: string | null;
  orderId: string;
  amountInr: number;
  amountPaise: number;
  currency: 'INR';
  planCode: Exclude<PlanCode, 'FREE'>;
  billingCycle: BillingCycle;
  durationDays: number;
  testMode: boolean;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
    };
  }
}

type Cycle = 'MONTHLY' | 'THREE_MONTH' | 'YEARLY';

const CYCLES: Array<{ id: Cycle; label: string; apiCycle: BillingCycle; unit: string }> = [
  { id: 'MONTHLY', label: 'Monthly', apiCycle: 'MONTHLY', unit: 'a month' },
  { id: 'THREE_MONTH', label: '3-month pass', apiCycle: 'THREE_MONTH_PASS', unit: 'for 3 months' },
  { id: 'YEARLY', label: 'Yearly', apiCycle: 'YEARLY', unit: 'a year' },
];

export default function PricingPage() {
  return (
    <AppGate>
      <PricingContent />
    </AppGate>
  );
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

function PricingContent() {
  const { user, refreshUser } = useAuth();
  const [plansData, setPlansData] = useState<PlansResponse | null>(null);
  const [statusData, setStatusData] = useState<BillingStatusResponse | null>(null);
  const [cycle, setCycle] = useState<Cycle>('MONTHLY');
  const [loading, setLoading] = useState(true);
  const [processingKey, setProcessingKey] = useState<string | null>(null);
  const [sandboxOrder, setSandboxOrder] = useState<OrderCreatedResponse | null>(null);
  const [banner, setBanner] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [plansRes, statusRes] = await Promise.all([
        apiFetch<PlansResponse>('/billing/plans', { skipAuth: true }),
        apiFetch<BillingStatusResponse>('/billing/status'),
      ]);
      setPlansData(plansRes);
      setStatusData(statusRes);
    } catch (err) {
      setBanner({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to load pricing & billing details.',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function verifyPayment(payload: {
    orderId: string;
    paymentId?: string;
    signature?: string;
    simulateSuccess?: boolean;
  }) {
    const res = await apiFetch<{ verified: boolean; subscription: SubscriptionDto }>('/billing/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSandboxOrder(null);
    setBanner({
      tone: 'green',
      text: `${res.subscription.planCode} (${res.subscription.billingCycle.replace(/_/g, ' ')}) is now active!`,
    });
    await Promise.all([loadAll(), refreshUser()]);
  }

  async function startCheckout(
    planCode: Exclude<PlanCode, 'FREE'>,
    billingCycle: BillingCycle,
  ) {
    const key = `${planCode}_${billingCycle}`;
    setProcessingKey(key);
    setBanner(null);

    try {
      const order = await apiFetch<OrderCreatedResponse>('/billing/create-order', {
        method: 'POST',
        body: JSON.stringify({ planCode, billingCycle }),
      });

      if (order.gateway === 'RAZORPAY' && order.razorpayKeyId && window.Razorpay) {
        const rzp = new window.Razorpay({
          key: order.razorpayKeyId,
          amount: order.amountPaise,
          currency: order.currency,
          name: 'ApplyPilot',
          description: `${order.planCode} — ${order.billingCycle.replace(/_/g, ' ')}`,
          order_id: order.orderId,
          prefill: {
            email: user?.email ?? '',
            name: user?.displayName ?? '',
          },
          theme: { color: '#0a0a0a' },
          handler: async (response: {
            razorpay_payment_id: string;
            razorpay_order_id: string;
            razorpay_signature: string;
          }) => {
            try {
              await verifyPayment({
                orderId: response.razorpay_order_id || order.orderId,
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
              });
            } catch (err) {
              setBanner({
                tone: 'red',
                text: err instanceof Error ? err.message : 'Payment signature verification failed.',
              });
            } finally {
              setProcessingKey(null);
            }
          },
          modal: {
            ondismiss: () => setProcessingKey(null),
          },
        });
        rzp.open();
        return;
      }

      if (order.testMode) {
        setSandboxOrder(order);
      } else {
        setBanner({
          tone: 'red',
          text: 'Razorpay checkout script unavailable. Refresh the page and retry.',
        });
      }
    } catch (err) {
      setBanner({
        tone: 'red',
        text: err instanceof ApiError ? err.message : 'Failed to initiate checkout.',
      });
    } finally {
      setProcessingKey(null);
    }
  }

  async function confirmSandboxPayment() {
    if (!sandboxOrder) return;
    setProcessingKey(`sandbox_${sandboxOrder.orderId}`);
    try {
      await verifyPayment({
        orderId: sandboxOrder.orderId,
        simulateSuccess: true,
      });
    } catch (err) {
      setBanner({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Sandbox verification failed.',
      });
    } finally {
      setProcessingKey(null);
    }
  }

  const activeSub = statusData?.activeSubscription ?? null;
  const plans = plansData?.plans?.length ? plansData.plans : PRICING_CATALOG;
  const currentCycleMeta = CYCLES.find((c) => c.id === cycle) ?? CYCLES[0];

  const priceOf = (t: PricingTierDto) =>
    cycle === 'MONTHLY'
      ? t.monthlyInr
      : cycle === 'THREE_MONTH'
        ? t.threeMonthPassInr
        : t.yearlyInr;

  const savingOf = (t: PricingTierDto) => {
    if (cycle === 'THREE_MONTH') return Math.max(0, t.monthlyInr * 3 - t.threeMonthPassInr);
    if (cycle === 'YEARLY') return Math.max(0, t.monthlyInr * 12 - t.yearlyInr);
    return 0;
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Crown className="h-5 w-5 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight">Pricing &amp; Plans</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Start free. Upgrade when you apply at volume. Prices are in Indian rupees.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={activeSub ? 'green' : 'neutral'}>
            Active Plan: {activeSub ? `${activeSub.planCode} (${activeSub.billingCycle.replace(/_/g, ' ')})` : 'FREE'}
          </Badge>
          <Badge tone={plansData?.gateway === 'RAZORPAY' ? 'blue' : 'amber'}>
            {plansData?.gateway === 'RAZORPAY' ? 'Razorpay Live/Test' : 'Sandbox Checkout Active'}
          </Badge>
        </div>
      </div>

      {banner && (
        <div
          className={
            banner.tone === 'green'
              ? 'rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300'
              : 'rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300'
          }
        >
          {banner.text}
        </div>
      )}

      {activeSub && (
        <Card className="p-5 border-emerald-500/30 bg-emerald-500/5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-500" />
                <span className="font-semibold">Your {activeSub.planCode} Subscription is Active</span>
                <Badge tone="green">{activeSub.status}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Billing cycle: <span className="font-medium text-foreground">{activeSub.billingCycle.replace(/_/g, ' ')}</span>
                {' · '}
                Valid until{' '}
                <span className="font-medium text-foreground">
                  {new Date(activeSub.endsAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                </span>
              </p>
            </div>
            <div className="text-sm font-medium text-muted-foreground">
              {activeSub.autoRenew ? 'Auto-renew enabled' : 'One-time pass / non-renewing'}
            </div>
          </div>
        </Card>
      )}

      {/* Landing-Page Pricing Grid */}
      <div
        className={`lp ${display.variable} ${body.variable}`}
        style={{ minHeight: 'auto', background: 'transparent' }}
      >
        <div>
          <h2 className="lp-h2 lp-display" style={{ fontSize: 'clamp(26px, 3vw, 38px)' }}>
            Start free. Upgrade when you apply at volume.
          </h2>
          <p className="lp-sub" style={{ marginTop: 10 }}>
            Prices are in Indian rupees. Pick the billing that suits you.
          </p>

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
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="lp-plan animate-pulse"
                  style={{ minHeight: 420, opacity: 0.6 }}
                />
              ))}
            </div>
          ) : (
            <div className="lp-plans">
              {/* Free Card */}
              <div className={`lp-plan${!activeSub ? ' is-pop' : ''}`}>
                <h3 className="lp-display">
                  Free
                  {!activeSub && <span className="lp-pop-badge">Current plan</span>}
                </h3>
                <div className="lp-plan-price">{inr(0)}</div>
                <div className="lp-plan-save" aria-hidden />
                <p className="lp-plan-tag">Every feature, with two daily limits.</p>
                <button
                  type="button"
                  disabled
                  className="lp-btn lp-btn-ghost lp-btn-block"
                  style={{ opacity: !activeSub ? 0.85 : 0.55, cursor: 'default' }}
                >
                  {!activeSub ? 'Active free plan' : 'Included baseline'}
                </button>
                <hr />
                <ul>
                  {FREE_FEATURES.map((f) => (
                    <li key={f.text}>{f.text}</li>
                  ))}
                  <li className="is-limit">{FREE_DAILY_TAILOR_LIMIT} tailored resumes a day</li>
                  <li className="is-limit">{FREE_DAILY_EMAIL_CHECK_LIMIT} email checks a day</li>
                </ul>
              </div>

              {/* Starter / Pro / Max Cards */}
              {plans.map((p) => {
                const price = priceOf(p);
                const save = savingOf(p);
                const isCurrent =
                  activeSub?.planCode === p.planCode &&
                  activeSub?.billingCycle === currentCycleMeta.apiCycle;
                const buttonKey = `${p.planCode}_${currentCycleMeta.apiCycle}`;
                const isHighlighted = Boolean(p.popular || isCurrent);

                return (
                  <div
                    className={`lp-plan${isHighlighted ? ' is-pop' : ''}`}
                    key={p.planCode}
                  >
                    <h3 className="lp-display">
                      {p.name}
                      {isCurrent ? (
                        <span className="lp-pop-badge">Active</span>
                      ) : p.popular ? (
                        <span className="lp-pop-badge">Most chosen</span>
                      ) : null}
                    </h3>
                    <div className="lp-plan-price">
                      {inr(price)}
                      <small>{currentCycleMeta.unit}</small>
                    </div>
                    <div className="lp-plan-save">{save > 0 ? `You save ${inr(save)}` : ''}</div>
                    <p className="lp-plan-tag">{p.tagline}</p>
                    <button
                      type="button"
                      disabled={Boolean(processingKey) || isCurrent}
                      onClick={() => void startCheckout(p.planCode, currentCycleMeta.apiCycle)}
                      className={`lp-btn lp-btn-block ${p.popular || isCurrent ? 'lp-btn-primary' : 'lp-btn-ghost'}`}
                      style={
                        isCurrent || processingKey
                          ? { opacity: 0.7, cursor: isCurrent ? 'default' : 'wait' }
                          : undefined
                      }
                    >
                      {processingKey === buttonKey
                        ? 'Starting checkout…'
                        : isCurrent
                          ? 'Current active plan'
                          : `Choose ${p.name}`}
                    </button>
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
            Pro and Max remove the daily limits on tailored resumes ({FREE_DAILY_TAILOR_LIMIT}/day) and email checks ({FREE_DAILY_EMAIL_CHECK_LIMIT}/day). Choose 3-month pass for a one-time 90-day sprint without recurring billing.
          </p>
        </div>
      </div>

      {/* Sandbox Checkout Confirmation Modal */}
      {sandboxOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <Card className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Instant Test Checkout</h3>
              <Badge tone="amber">SANDBOX MODE</Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              Razorpay live keys are not configured in `.env`, so sandbox test mode is enabled for immediate end-to-end verification.
            </p>
            <div className="rounded-lg border border-border bg-muted/40 p-4 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Plan</span>
                <span className="font-semibold">{sandboxOrder.planCode}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Billing Cycle</span>
                <span className="font-medium">{sandboxOrder.billingCycle.replace(/_/g, ' ')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Duration</span>
                <span>{sandboxOrder.durationDays} days</span>
              </div>
              <div className="flex justify-between border-t border-border pt-2 mt-2">
                <span className="font-medium">Total Payable</span>
                <span className="text-base font-bold">{inr(sandboxOrder.amountInr)} INR</span>
              </div>
            </div>
            <div className="flex gap-3">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setSandboxOrder(null)}
                disabled={Boolean(processingKey)}
              >
                Cancel
              </Button>
              <Button
                className="flex-1"
                onClick={() => void confirmSandboxPayment()}
                disabled={Boolean(processingKey)}
              >
                {processingKey ? 'Verifying...' : `Pay ${inr(sandboxOrder.amountInr)} (Test)`}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Payment Ledger */}
      <Card className="p-6 space-y-4">
        <div>
          <h2 className="font-semibold">Recent Payments &amp; Invoices</h2>
          <p className="text-xs text-muted-foreground">
            Every subscription order, Razorpay receipt, 3-month pass, and admin grant appears here.
          </p>
        </div>
        {statusData?.payments?.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="pb-2 pr-4">Date</th>
                  <th className="pb-2 pr-4">Plan</th>
                  <th className="pb-2 pr-4">Cycle</th>
                  <th className="pb-2 pr-4">Gateway</th>
                  <th className="pb-2 pr-4">Amount</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2">Order ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {statusData.payments.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 pr-4 text-xs text-muted-foreground">
                      {new Date(tx.createdAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </td>
                    <td className="py-2.5 pr-4 font-medium">{tx.planCode}</td>
                    <td className="py-2.5 pr-4 text-xs">{tx.billingCycle.replace(/_/g, ' ')}</td>
                    <td className="py-2.5 pr-4 text-xs">{tx.gateway}</td>
                    <td className="py-2.5 pr-4 font-semibold">{inr(tx.amountInr)}</td>
                    <td className="py-2.5 pr-4">
                      <Badge
                        tone={
                          tx.status === 'COMPLETED'
                            ? 'green'
                            : tx.status === 'FAILED'
                              ? 'red'
                              : 'amber'
                        }
                      >
                        {tx.status}
                      </Badge>
                    </td>
                    <td className="py-2.5 font-mono text-xs text-muted-foreground">
                      {tx.gatewayOrderId || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No payments recorded yet.</p>
        )}
      </Card>
    </div>
  );
}
