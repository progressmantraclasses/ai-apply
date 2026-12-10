'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { adminFetch } from '@/lib/admin-api';
import { BarSeries, Breakdown, Stat, WindowPicker, type SeriesPoint } from './charts';
import { formatDateTime, formatInr, Panel, StatusPill } from './ui';

interface Row {
  key: string;
  count: number;
  amount?: number;
  pct?: number;
}

interface UserAnalytics {
  windowDays: number;
  generatedAt: string;
  totals: {
    users: number;
    suspended: number;
    newInWindow: number;
    activeInWindow: number;
    webActiveInWindow: number;
    extensionActiveInWindow: number;
    recruiters: number;
    admins: number;
  };
  byRole: Row[];
  byProvider: Row[];
  byPlan: Row[];
  funnel: Row[];
  engagement: { applicationsInWindow: number; aiGenerationsInWindow: number; resumesInWindow: number };
  series: { signups: SeriesPoint[]; logins: SeriesPoint[]; applications: SeriesPoint[] };
}

interface PaymentAnalytics {
  windowDays: number;
  generatedAt: string;
  totals: {
    revenueInWindow: number;
    revenueAllTime: number;
    paymentsInWindow: number;
    completedInWindow: number;
    failedInWindow: number;
    refundedInWindow: number;
    refundedAmountInWindow: number;
    averageOrderValue: number;
    successRate: number | null;
    activeSubscriptions: number;
    estimatedMrr: number;
    expiringIn7Days: number;
    stuckPending: number;
  };
  byStatus: Row[];
  byPlan: Row[];
  byCycle: Row[];
  byGateway: Row[];
  series: SeriesPoint[];
  recentFailed: Array<{
    id: string;
    planCode: string;
    billingCycle: string;
    amountInr: number;
    gateway: string;
    createdAt: string;
    user: { email: string };
  }>;
}

function useAnalytics<T>(path: string, days: number, refreshSignal: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminFetch<T>(path + '?days=' + days));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [path, days]);
  useEffect(() => {
    void load();
  }, [load, refreshSignal]);
  return { data, error, loading };
}

function Header({ title, note, days, onDays }: { title: string; note: string; days: number; onDays: (n: number) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold text-white">{title}</h2>
        <p className="text-xs text-zinc-500">{note}</p>
      </div>
      <WindowPicker value={days} onChange={onDays} />
    </div>
  );
}

function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">{error}</div>;
}

/* ------------------------------------------------------------------ users */

export function UserAnalyticsPanel({ refreshSignal }: { refreshSignal: number }) {
  const [days, setDays] = useState(30);
  const { data, error, loading } = useAnalytics<UserAnalytics>('/admin/analytics/users', days, refreshSignal);

  return (
    <div className="space-y-6">
      <Header
        title="User analytics"
        note="Sign-ups, activity, plans and the activation funnel. Aggregates only: no personal data is shown here."
        days={days}
        onDays={setDays}
      />
      <ErrorNote error={error} />
      {!data ? (
        <Panel className="p-10 text-center text-xs text-zinc-500">{loading ? 'Loading analytics…' : 'No data.'}</Panel>
      ) : (
        <>
          <Panel className="grid grid-cols-2 divide-x divide-y divide-zinc-800/80 sm:grid-cols-4 sm:divide-y-0">
            <Stat label="Total users" value={formatInr(data.totals.users)} hint={data.totals.suspended + ' suspended'} />
            <Stat label={'New (' + data.windowDays + 'd)'} value={formatInr(data.totals.newInWindow)} tone="text-sky-300" />
            <Stat label={'Active (' + data.windowDays + 'd)'} value={formatInr(data.totals.activeInWindow)} hint="logged in" tone="text-emerald-300" />
            <Stat
              label="Web / Extension active"
              value={data.totals.webActiveInWindow + ' / ' + data.totals.extensionActiveInWindow}
              hint={'in ' + data.windowDays + ' days'}
            />
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Daily sign-ups</h3>
              <BarSeries data={data.series.signups} valueKey="count" color="bg-sky-500" />
            </Panel>
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Daily active (by last login)</h3>
              <BarSeries data={data.series.logins} valueKey="count" color="bg-emerald-500" />
            </Panel>
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Applications tracked per day</h3>
              <BarSeries data={data.series.applications} valueKey="count" color="bg-violet-500" />
            </Panel>
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Activation funnel</h3>
              <Breakdown rows={data.funnel.map((f) => ({ key: f.key, count: f.count }))} tone="bg-amber-500" />
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Plans</h3>
              <Breakdown rows={data.byPlan} />
            </Panel>
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Roles</h3>
              <Breakdown rows={data.byRole} tone="bg-sky-500" />
            </Panel>
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Sign-in method</h3>
              <Breakdown rows={data.byProvider} tone="bg-violet-500" />
            </Panel>
          </div>

          <Panel className="grid divide-y divide-zinc-800/80 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <Stat label={'Applications (' + data.windowDays + 'd)'} value={formatInr(data.engagement.applicationsInWindow)} />
            <Stat label={'AI generations (' + data.windowDays + 'd)'} value={formatInr(data.engagement.aiGenerationsInWindow)} />
            <Stat label={'Resumes uploaded (' + data.windowDays + 'd)'} value={formatInr(data.engagement.resumesInWindow)} />
          </Panel>
          <p className="text-[11px] text-zinc-600">Generated {formatDateTime(data.generatedAt)}</p>
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- payments */

export function PaymentAnalyticsPanel({ refreshSignal }: { refreshSignal: number }) {
  const [days, setDays] = useState(30);
  const { data, error, loading } = useAnalytics<PaymentAnalytics>('/admin/analytics/payments', days, refreshSignal);
  const inr = (n: number) => '₹' + formatInr(n);

  return (
    <div className="space-y-6">
      <Header
        title="Payment analytics"
        note="Revenue, success rate and subscriptions. The transaction list is under Payments & Plans."
        days={days}
        onDays={setDays}
      />
      <ErrorNote error={error} />
      {!data ? (
        <Panel className="p-10 text-center text-xs text-zinc-500">{loading ? 'Loading analytics…' : 'No data.'}</Panel>
      ) : (
        <>
          <Panel className="grid grid-cols-2 divide-x divide-y divide-zinc-800/80 sm:grid-cols-4 sm:divide-y-0">
            <Stat label={'Revenue (' + data.windowDays + 'd)'} value={inr(data.totals.revenueInWindow)} tone="text-emerald-300" hint={'All time ' + inr(data.totals.revenueAllTime)} />
            <Stat
              label="Success rate"
              value={data.totals.successRate === null ? '—' : data.totals.successRate + '%'}
              hint={data.totals.completedInWindow + ' paid · ' + data.totals.failedInWindow + ' failed'}
            />
            <Stat label="Average order" value={inr(data.totals.averageOrderValue)} />
            <Stat label="Estimated MRR" value={inr(data.totals.estimatedMrr)} hint={data.totals.activeSubscriptions + ' active subscriptions'} tone="text-sky-300" />
          </Panel>

          <Panel className="grid grid-cols-2 divide-x divide-y divide-zinc-800/80 sm:grid-cols-4 sm:divide-y-0">
            <Stat label="Payments (all statuses)" value={formatInr(data.totals.paymentsInWindow)} />
            <Stat label="Refunded" value={data.totals.refundedInWindow} hint={inr(data.totals.refundedAmountInWindow)} tone="text-amber-300" />
            <Stat label="Expiring in 7 days" value={data.totals.expiringIn7Days} tone="text-amber-300" />
            <Stat label="Stuck pending (>1h)" value={data.totals.stuckPending} tone={data.totals.stuckPending ? 'text-red-300' : 'text-white'} />
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Revenue per day</h3>
              <BarSeries data={data.series} valueKey="revenue" color="bg-emerald-500" format={inr} />
            </Panel>
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Failed payments per day</h3>
              <BarSeries data={data.series} valueKey="failed" color="bg-red-500" />
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Revenue by plan</h3>
              <Breakdown rows={data.byPlan} />
            </Panel>
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">By billing cycle</h3>
              <Breakdown rows={data.byCycle} tone="bg-sky-500" />
            </Panel>
            <Panel className="space-y-3 p-5">
              <h3 className="text-sm font-medium text-white">Payment status</h3>
              <Breakdown rows={data.byStatus} tone="bg-violet-500" />
            </Panel>
          </div>

          <Panel className="overflow-hidden">
            <div className="border-b border-zinc-800/80 px-5 py-3.5">
              <h3 className="text-sm font-medium text-white">Recent failed payments</h3>
            </div>
            <div className="divide-y divide-zinc-800/60">
              {data.recentFailed.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                  <span className="text-zinc-200">{p.user.email}</span>
                  <span className="text-zinc-400">
                    {p.planCode} · {p.billingCycle.replace(/_/g, ' ')} · {inr(p.amountInr)} · {p.gateway}
                  </span>
                  <StatusPill tone="danger">{formatDateTime(p.createdAt)}</StatusPill>
                </div>
              ))}
              {data.recentFailed.length === 0 && <p className="px-5 py-6 text-center text-xs text-zinc-500">No failed payments.</p>}
            </div>
          </Panel>
          <p className="text-[11px] text-zinc-600">Generated {formatDateTime(data.generatedAt)}</p>
        </>
      )}
    </div>
  );
}
