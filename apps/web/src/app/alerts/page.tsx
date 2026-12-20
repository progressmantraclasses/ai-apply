'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Trash2, Zap } from 'lucide-react';
import { AppGate } from '@/components/app-gate';
import { Badge, Button, Card, Input } from '@/components/ui';
import { apiFetch } from '@/lib/api';

type JobKind = 'INTERNSHIP' | 'FRESHER' | 'FULL_TIME';
const KINDS: Array<{ value: JobKind; label: string }> = [
  { value: 'INTERNSHIP', label: 'Internship' },
  { value: 'FRESHER', label: 'Fresher' },
  { value: 'FULL_TIME', label: 'Full-time' },
];

interface Alert {
  id: string;
  name: string;
  isActive: boolean;
  filters: { query?: string; types?: JobKind[]; locations?: string[]; minMatch?: number };
}
interface Rule {
  id: string;
  name: string;
  isActive: boolean;
  minMatchScore: number;
  jobTypes: JobKind[] | null;
  locations: string[] | null;
  minStipend: number | null;
  minSalary: number | null;
  maxPerDay: number;
}
interface Pacing {
  dailyCap: number;
  usedToday: number;
  remainingToday: number;
  delayMsMin: number;
  delayMsMax: number;
}

const csv = (v: string) => v.split(',').map((s) => s.trim()).filter(Boolean);
const selectCls = 'h-10 rounded-lg border border-border bg-background px-3 text-sm';

function KindPicker({ value, onChange }: { value: JobKind[]; onChange: (v: JobKind[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {KINDS.map((k) => {
        const on = value.includes(k.value);
        return (
          <button
            key={k.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== k.value) : [...value, k.value])}
            className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted'}`}
          >
            {k.label}
          </button>
        );
      })}
    </div>
  );
}

export default function AlertsPage() {
  return (
    <AppGate>
      <AlertsContent />
    </AppGate>
  );
}

function AlertsContent() {
  const qc = useQueryClient();
  const alerts = useQuery({ queryKey: ['alerts'], queryFn: () => apiFetch<Alert[]>('/career/alerts') });
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => apiFetch<Rule[]>('/career/rules') });
  const pacing = useQuery({ queryKey: ['pacing'], queryFn: () => apiFetch<Pacing>('/career/rules/pacing') });

  const [alertName, setAlertName] = useState('');
  const [alertQuery, setAlertQuery] = useState('');
  const [alertCities, setAlertCities] = useState('');
  const [alertTypes, setAlertTypes] = useState<JobKind[]>([]);
  const [alertMin, setAlertMin] = useState('65');
  const [note, setNote] = useState<string | null>(null);

  const [ruleName, setRuleName] = useState('');
  const [ruleTypes, setRuleTypes] = useState<JobKind[]>([]);
  const [ruleCities, setRuleCities] = useState('');
  const [ruleMin, setRuleMin] = useState('80');
  const [ruleCap, setRuleCap] = useState('10');
  const [ruleStipend, setRuleStipend] = useState('');

  const createAlert = useMutation({
    mutationFn: () =>
      apiFetch('/career/alerts', {
        method: 'POST',
        body: JSON.stringify({
          name: alertName || alertQuery || 'My alert',
          filters: { query: alertQuery || undefined, types: alertTypes, locations: csv(alertCities), minMatch: Number(alertMin) || 65 },
        }),
      }),
    onSuccess: () => {
      setAlertName('');
      setAlertQuery('');
      setAlertCities('');
      void qc.invalidateQueries({ queryKey: ['alerts'] });
    },
  });
  const deleteAlert = useMutation({ mutationFn: (id: string) => apiFetch(`/career/alerts/${id}`, { method: 'DELETE' }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['alerts'] }) });
  const toggleAlert = useMutation({
    mutationFn: (a: Alert) => apiFetch(`/career/alerts/${a.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !a.isActive }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['alerts'] }),
  });
  const runAlert = useMutation({
    mutationFn: (id: string) => apiFetch<{ found: number }>(`/career/alerts/${id}/run`, { method: 'POST' }),
    onSuccess: (r) => setNote(r.found ? `${r.found} new matching job${r.found === 1 ? '' : 's'} found. Check your notifications.` : 'No new matching jobs since the last check.'),
  });

  const createRule = useMutation({
    mutationFn: () =>
      apiFetch('/career/rules', {
        method: 'POST',
        body: JSON.stringify({
          name: ruleName || 'My rule',
          minMatchScore: Number(ruleMin) || 80,
          jobTypes: ruleTypes,
          locations: csv(ruleCities),
          maxPerDay: Number(ruleCap) || 10,
          minStipend: ruleStipend ? Number(ruleStipend) : null,
        }),
      }),
    onSuccess: () => {
      setRuleName('');
      void qc.invalidateQueries({ queryKey: ['rules'] });
      void qc.invalidateQueries({ queryKey: ['pacing'] });
    },
  });
  const deleteRule = useMutation({ mutationFn: (id: string) => apiFetch(`/career/rules/${id}`, { method: 'DELETE' }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['rules'] }) });
  const toggleRule = useMutation({
    mutationFn: (r: Rule) => apiFetch(`/career/rules/${r.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !r.isActive }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['rules'] }),
  });
  const runRules = useMutation({
    mutationFn: () => apiFetch<{ queued: number; skipped: Array<{ why: string }> }>('/career/rules/run', { method: 'POST' }),
    onSuccess: (r) => {
      setNote(r.queued ? `${r.queued} job${r.queued === 1 ? '' : 's'} added to your Auto-Apply Queue for review.` : r.skipped[0]?.why ?? 'No jobs match your rules right now.');
      void qc.invalidateQueries({ queryKey: ['pacing'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Alerts and Auto-Apply Rules</h1>
        <p className="text-sm text-muted-foreground">Get told when a good job appears, and let rules fill your apply queue. You always review before anything is submitted.</p>
      </div>
      {note && (
        <div className="rounded-lg border border-border bg-card px-4 py-2.5 text-sm" role="status">
          {note}
        </div>
      )}

      <Card className="p-5 space-y-4">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Bell className="h-4 w-4" /> Job alerts
        </h2>
        <div className="grid gap-3 md:grid-cols-4">
          <Input value={alertName} onChange={(e) => setAlertName(e.target.value)} placeholder="Alert name" aria-label="Alert name" />
          <Input value={alertQuery} onChange={(e) => setAlertQuery(e.target.value)} placeholder="Keyword, e.g. React" aria-label="Keyword" />
          <Input value={alertCities} onChange={(e) => setAlertCities(e.target.value)} placeholder="Cities, comma separated" aria-label="Cities" />
          <Input value={alertMin} onChange={(e) => setAlertMin(e.target.value)} placeholder="Min match %" inputMode="numeric" aria-label="Minimum match percent" />
        </div>
        <KindPicker value={alertTypes} onChange={setAlertTypes} />
        <Button size="sm" onClick={() => createAlert.mutate()} disabled={createAlert.isPending}>
          Save alert
        </Button>
        {createAlert.isError && <p className="text-xs text-red-600">{(createAlert.error as Error).message}</p>}
        <ul className="divide-y divide-border">
          {(alerts.data ?? []).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <p className="text-sm font-medium">
                  {a.name} {!a.isActive && <Badge>Paused</Badge>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[a.filters.query, (a.filters.types ?? []).join('/').toLowerCase(), (a.filters.locations ?? []).join(', '), a.filters.minMatch ? `${a.filters.minMatch}%+` : ''].filter(Boolean).join(' • ')}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => runAlert.mutate(a.id)}>
                  Check now
                </Button>
                <Button size="sm" variant="outline" onClick={() => toggleAlert.mutate(a)}>
                  {a.isActive ? 'Pause' : 'Resume'}
                </Button>
                <Button size="sm" variant="ghost" aria-label="Delete alert" onClick={() => deleteAlert.mutate(a.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="p-5 space-y-4">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Zap className="h-4 w-4" /> Auto-apply rules
        </h2>
        {pacing.data && (
          <p className="text-xs text-muted-foreground">
            Today: {pacing.data.usedToday} of {pacing.data.dailyCap} used. Applications are spaced {Math.round(pacing.data.delayMsMin / 1000)} to {Math.round(pacing.data.delayMsMax / 1000)} seconds apart, with a pause after every few, so your accounts stay safe.
          </p>
        )}
        <div className="grid gap-3 md:grid-cols-5">
          <Input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Rule name" aria-label="Rule name" />
          <Input value={ruleMin} onChange={(e) => setRuleMin(e.target.value)} placeholder="Min match %" inputMode="numeric" aria-label="Minimum match percent" />
          <Input value={ruleCities} onChange={(e) => setRuleCities(e.target.value)} placeholder="Cities (blank = any)" aria-label="Cities" />
          <Input value={ruleStipend} onChange={(e) => setRuleStipend(e.target.value)} placeholder="Min stipend ₹/month" inputMode="numeric" aria-label="Minimum stipend" />
          <Input value={ruleCap} onChange={(e) => setRuleCap(e.target.value)} placeholder="Max per day" inputMode="numeric" aria-label="Maximum per day" />
        </div>
        <KindPicker value={ruleTypes} onChange={setRuleTypes} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => createRule.mutate()} disabled={createRule.isPending}>
            Save rule
          </Button>
          <Button size="sm" variant="outline" onClick={() => runRules.mutate()} disabled={runRules.isPending}>
            Run rules now
          </Button>
        </div>
        {createRule.isError && <p className="text-xs text-red-600">{(createRule.error as Error).message}</p>}
        <ul className="divide-y divide-border">
          {(rules.data ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <p className="text-sm font-medium">
                  {r.name} {!r.isActive && <Badge>Paused</Badge>}
                </p>
                <p className="text-xs text-muted-foreground">
                  Match {r.minMatchScore}%+ • {(r.jobTypes ?? []).join('/').toLowerCase() || 'any type'} • {(r.locations ?? []).join(', ') || 'any city'} • up to {r.maxPerDay}/day
                  {r.minStipend ? ` • stipend ₹${r.minStipend}+` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => toggleRule.mutate(r)}>
                  {r.isActive ? 'Pause' : 'Resume'}
                </Button>
                <Button size="sm" variant="ghost" aria-label="Delete rule" onClick={() => deleteRule.mutate(r.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
