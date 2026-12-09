'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Crown,
  IndianRupee,
  ShieldCheck,
  Sparkles,
  Timer,
  Zap,
} from 'lucide-react';
import type {
  BillingCycle,
  PaymentTransactionDto,
  PlanCode,
  PricingTierDto,
  SubscriptionDto,
} from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { useAuth } from '@/components/providers';
import { Badge, Button, Card } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';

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

export default function PricingPage() {
  return (
    <AppGate>
      <PricingContent />
    </AppGate>
  );
}

function formatInr(amount: number) {
  return new Intl.NumberFormat('en-IN').format(amount);
}

function PricingContent() {
  const { user, refreshUser } = useAuth();
  const [plansData, setPlansData] = useState<PlansResponse | null>(null);
  const [statusData, setStatusData] = useState<BillingStatusResponse | null>(null);
  const [cycle, setCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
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
          theme: { color: '#4f46e5' },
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

  const activeSub = statusData?.activeSubscription;
  const plans = plansData?.plans ?? [];

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Crown className="h-6 w-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight">Pricing, Yearly Plans & 3-Month Pass</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Simple INR plans for every stage of your job hunt. Choose monthly, save with annual, or grab a one-time 3-month pass.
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
        <Card className="p-5 bg-gradient-to-r from-primary/5 via-background to-background border-primary/20">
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
                Valid until <span className="font-medium text-foreground">{new Date(activeSub.endsAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</span>
              </p>
            </div>
            <div className="text-sm font-medium text-muted-foreground">
              {activeSub.autoRenew ? 'Auto-renew enabled' : 'One-time pass / non-renewing'}
            </div>
          </div>
        </Card>
      )}

      {/* Monthly vs Yearly Toggle */}
      <div className="flex flex-col items-center gap-3">
        <div className="inline-flex rounded-xl border border-border bg-muted p-1">
          <button
            type="button"
            onClick={() => setCycle('MONTHLY')}
            className={
              cycle === 'MONTHLY'
                ? 'rounded-lg bg-card px-5 py-2 text-sm font-semibold text-foreground shadow-sm'
                : 'rounded-lg px-5 py-2 text-sm font-medium text-muted-foreground hover:text-foreground'
            }
          >
            Monthly Billing
          </button>
          <button
            type="button"
            onClick={() => setCycle('YEARLY')}
            className={
              cycle === 'YEARLY'
                ? 'flex items-center gap-2 rounded-lg bg-card px-5 py-2 text-sm font-semibold text-foreground shadow-sm'
                : 'flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-medium text-muted-foreground hover:text-foreground'
            }
          >
            Yearly Billing
            <Badge tone="green">2 Months Free</Badge>
          </button>
        </div>
      </div>

      {/* Main Monthly / Yearly Tier Grid */}
      {loading ? (
        <div className="grid gap-6 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="h-80 animate-pulse p-6 bg-muted/30" />
          ))}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {plans.map((tier) => {
            const price = cycle === 'MONTHLY' ? tier.monthlyInr : tier.yearlyInr;
            const isCurrent =
              activeSub?.planCode === tier.planCode && activeSub?.billingCycle === cycle;
            const buttonKey = `${tier.planCode}_${cycle}`;
            const isPro = tier.planCode === 'PRO';

            return (
              <Card
                key={tier.planCode}
                className={
                  isPro
                    ? 'relative flex flex-col justify-between border-2 border-primary p-6 shadow-md'
                    : 'flex flex-col justify-between p-6'
                }
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-bold">{tier.name}</h2>
                    {tier.popular ? (
                      <Badge tone="blue">Most Popular</Badge>
                    ) : tier.planCode === 'MAX' ? (
                      <Badge tone="amber">Max Power</Badge>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground">{tier.tagline}</p>

                  <div className="mt-5 flex items-baseline gap-1">
                    <IndianRupee className="h-5 w-5 self-center text-muted-foreground" />
                    <span className="text-4xl font-extrabold tracking-tight">{formatInr(price)}</span>
                    <span className="text-sm text-muted-foreground">
                      / {cycle === 'MONTHLY' ? 'month' : 'year'}
                    </span>
                  </div>
                  {cycle === 'YEARLY' && (
                    <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                      Effective ₹{formatInr(Math.round(tier.yearlyInr / 12))}/mo — Save ₹
                      {formatInr(tier.monthlyInr * 12 - tier.yearlyInr)}/yr
                    </p>
                  )}

                  <ul className="mt-6 space-y-2.5 text-sm">
                    {tier.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Button
                  variant={isPro ? 'primary' : 'outline'}
                  className="mt-7 w-full"
                  disabled={Boolean(processingKey) || isCurrent}
                  onClick={() => void startCheckout(tier.planCode, cycle)}
                >
                  <Zap className="h-4 w-4" />
                  {processingKey === buttonKey
                    ? 'Starting Checkout...'
                    : isCurrent
                      ? 'Current Active Plan'
                      : `Choose ${tier.name} (${cycle === 'MONTHLY' ? '₹' + formatInr(price) + '/mo' : '₹' + formatInr(price) + '/yr'})`}
                </Button>
              </Card>
            );
          })}
        </div>
      )}

      {/* 3-Month Career Pass Section directly below */}
      <div className="space-y-4 pt-2">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Timer className="h-5 w-5 text-amber-500" />
              <h2 className="text-xl font-bold tracking-tight">3-Month Career Pass (One-Time, 90 Days)</h2>
            </div>
            <p className="text-sm text-muted-foreground">
              Need an intense 90-day placement or internship sprint without recurring monthly billing? Pick a 3-Month Pass below.
            </p>
          </div>
          <Badge tone="amber">No Auto-Renew · Instant 90-Day Unlock</Badge>
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          {plans.map((tier) => {
            const key = `${tier.planCode}_THREE_MONTH_PASS`;
            const monthly3x = tier.monthlyInr * 3;
            const savings = monthly3x - tier.threeMonthPassInr;
            const isCurrentPass =
              activeSub?.planCode === tier.planCode &&
              activeSub?.billingCycle === 'THREE_MONTH_PASS';

            return (
              <Card key={key} className="flex flex-col justify-between p-5 border-amber-500/20">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-amber-500" />
                      {tier.name} 3-Month Pass
                    </span>
                    <Badge tone="neutral">90 Days</Badge>
                  </div>

                  <div className="mt-4 flex items-baseline gap-1.5">
                    <span className="text-3xl font-extrabold">₹{formatInr(tier.threeMonthPassInr)}</span>
                    <span className="text-xs line-through text-muted-foreground">
                      ₹{formatInr(monthly3x)}
                    </span>
                    {savings > 0 && (
                      <Badge tone="green">Save ₹{formatInr(savings)}</Badge>
                    )}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Includes every {tier.name} benefit for 90 days cleanly as a single payment.
                  </p>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-5 w-full"
                  disabled={Boolean(processingKey) || isCurrentPass}
                  onClick={() => void startCheckout(tier.planCode, 'THREE_MONTH_PASS')}
                >
                  <CreditCard className="h-4 w-4" />
                  {processingKey === key
                    ? 'Preparing Pass...'
                    : isCurrentPass
                      ? 'Active 3-Month Pass'
                      : `Get 3-Month Pass · ₹${formatInr(tier.threeMonthPassInr)}`}
                </Button>
              </Card>
            );
          })}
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
                <span className="text-base font-bold">₹{formatInr(sandboxOrder.amountInr)} INR</span>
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
                {processingKey ? 'Verifying...' : `Pay ₹${formatInr(sandboxOrder.amountInr)} (Test)`}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Payment Ledger */}
      <Card className="p-6 space-y-4">
        <div>
          <h2 className="font-semibold">Recent Payments & Invoices</h2>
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
                    <td className="py-2.5 pr-4 font-semibold">₹{formatInr(tx.amountInr)}</td>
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
