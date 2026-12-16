'use client';

import { useEffect, useState } from 'react';
import { Bricolage_Grotesque, IBM_Plex_Sans } from 'next/font/google';
import { ShieldCheck } from 'lucide-react';
import { PRICING_CATALOG } from '@applypilot/config';
import type {
  BillingCycle,
  PaymentTransactionDto,
  PlanCode,
  PricingTierDto,
  SubscriptionDto,
} from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { PricingShowcase } from '@/components/landing/pricing-section';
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

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={activeSub ? 'green' : 'neutral'}>
            Active Plan: {activeSub ? `${activeSub.planCode} (${activeSub.billingCycle.replace(/_/g, ' ')})` : 'FREE'}
          </Badge>
          <Badge tone={plansData?.gateway === 'RAZORPAY' ? 'green' : 'amber'}>
            {plansData?.gateway === 'RAZORPAY' ? 'Razorpay Checkout Active' : 'Sandbox Checkout Active'}
          </Badge>
        </div>
      </div>

      {banner && (
        <div
          className={
            banner.tone === 'green'
              ? 'rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300'
              : 'rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300'
          }
        >
          {banner.text}
        </div>
      )}

      {activeSub && (
        <Card className="p-5 border-emerald-500/40 bg-emerald-500/5">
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

      <div
        className={`lp ${display.variable} ${body.variable}`}
        style={{ minHeight: 'auto', background: 'transparent' }}
      >
        <PricingShowcase
          mode="checkout"
          plans={plans}
          loading={loading}
          activeSubscription={activeSub}
          processingKey={processingKey}
          onSelectPlan={(planCode, billingCycle) => void startCheckout(planCode, billingCycle)}
        />
      </div>

      {sandboxOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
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
