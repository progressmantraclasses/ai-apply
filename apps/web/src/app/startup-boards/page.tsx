'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Rocket, Search, Square, Trash2, X } from 'lucide-react';
import type { JobDto } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { QueueResumeModal, type QueueTargetJob } from '@/components/queue-resume-modal';
import { Badge, Button, Card, Input } from '@/components/ui';
import { matchesJobFilter, type JobLevelInfo } from '@applypilot/config';
import { JobFilterBar, JobLevelLabel } from '@/components/job-filter-bar';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';
import { useJobFilter } from '@/lib/job-filter';
import {
  type DiscoveredJobDto,
  type DiscoveryPlatformInfo,
  type DiscoveryStatusDto,
  clearDiscovery,
  getDiscovery,
  getDiscoveryPlatforms,
  pingExtension,
  startDiscovery,
  stopDiscovery,
} from '@/lib/extension-bridge';

const CATEGORY_LABEL: Record<DiscoveryPlatformInfo['category'], string> = {
  startup: 'Startup job boards',
  'vc-board': 'VC portfolio boards',
  remote: 'Remote job boards',
  custom: 'Custom',
};

const STATE_TONE = {
  PENDING: 'neutral',
  RUNNING: 'blue',
  DONE: 'green',
  EMPTY: 'amber',
  NEEDS_LOGIN: 'amber',
  FAILED: 'red',
} as const;

export default function StartupBoardsPage() {
  return (
    <AppGate>
      <StartupBoardsContent />
    </AppGate>
  );
}

function StartupBoardsContent() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [platforms, setPlatforms] = useState<DiscoveryPlatformInfo[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customUrls, setCustomUrls] = useState<string[]>([]);
  const [status, setStatus] = useState<DiscoveryStatusDto | null>(null);
  const [jobs, setJobs] = useState<DiscoveredJobDto[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [queueJobs, setQueueJobs] = useState<QueueTargetJob[]>([]);
  const [importingId, setImportingId] = useState<string | null>(null);
  const { filter: jobFilter } = useJobFilter();

  const refresh = useCallback(async () => {
    try {
      const res = await getDiscovery();
      setStatus(res.status);
      setJobs(res.jobs);
    } catch {
      // extension not reachable; the connection banner explains it
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const ping = await pingExtension();
      setConnected(ping.connected);
      if (!ping.connected) return;
      try {
        setPlatforms(await getDiscoveryPlatforms());
      } catch {
        setError('Update the JobSpirit extension (reload it in chrome://extensions) to use startup boards.');
      }
      await refresh();
    })();
  }, [refresh]);

  // Poll while a search is running.
  useEffect(() => {
    if (!status?.running) return;
    const t = window.setInterval(() => void refresh(), 1500);
    return () => window.clearInterval(t);
  }, [status?.running, refresh]);

  const grouped = useMemo(() => {
    const map = new Map<string, DiscoveryPlatformInfo[]>();
    for (const p of platforms) map.set(p.category, [...(map.get(p.category) ?? []), p]);
    return [...map.entries()];
  }, [platforms]);

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const addCustom = () => {
    try {
      const u = new URL(customUrl.trim());
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
      setCustomUrls((c) => (c.includes(u.toString()) ? c : [...c, u.toString()].slice(0, 10)));
      setCustomUrl('');
      setError(null);
    } catch {
      setError('Enter a full job-board URL, e.g. https://jobs.example.com/jobs');
    }
  };

  const start = async () => {
    setError(null);
    try {
      setStatus(await startDiscovery({ query, location, platformIds: selected, customUrls, jobFilter }));
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start search');
    }
  };

  const addToQueue = async (job: DiscoveredJobDto) => {
    setImportingId(job.id);
    setError(null);
    try {
      // Only this explicit action sends a listing to the server (existing URL-import flow).
      const imported = await apiFetch<JobDto>('/jobs/import-url', {
        method: 'POST',
        body: JSON.stringify({ url: job.url }),
      });
      setQueueJobs([{ id: imported.id, title: imported.title, companyName: imported.companyName }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not import this listing');
    } finally {
      setImportingId(null);
    }
  };

  // The same job type / experience filter as everywhere else, applied to what is already saved in this browser.
  const levelOfJob = (j: DiscoveredJobDto): JobLevelInfo => ({
    jobType: (j.jobType as JobLevelInfo['jobType']) ?? 'UNKNOWN',
    careerLevel: (j.careerLevel as JobLevelInfo['careerLevel']) ?? 'UNKNOWN',
    minYears: j.minExperience ?? null,
    maxYears: j.maxExperience ?? null,
    fresherFriendly: Boolean(j.fresherFriendly),
  });
  const typeFiltered = jobs.filter((j) => matchesJobFilter(levelOfJob(j), jobFilter));
  const visibleJobs = typeFiltered.filter((j) =>
    `${j.title} ${j.company} ${j.location} ${j.platformName}`.toLowerCase().includes(filter.toLowerCase()),
  );
  const canSearch = connected && !status?.running && (selected.length > 0 || customUrls.length > 0);

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Rocket className="h-6 w-6" /> Startup &amp; VC Job Boards
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The extension opens each board in your own Chrome (using your logins), reads the listings and keeps them in this
          browser only.
        </p>
      </div>

      {connected === false && (
        <Card className="border-amber-500/40 p-4 text-sm">
          JobSpirit extension not detected. Install or reload it, then refresh this page.
        </Card>
      )}
      {error && <Card className="border-red-500/40 p-4 text-sm text-red-600">{error}</Card>}

      <Card className="space-y-5 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input placeholder="Role or keyword (e.g. backend engineer)" value={query} onChange={(e) => setQuery(e.target.value)} />
          <Input placeholder="Location (optional)" value={location} onChange={(e) => setLocation(e.target.value)} />
        </div>

        {grouped.map(([category, items]) => (
          <div key={category}>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {CATEGORY_LABEL[category as DiscoveryPlatformInfo['category']] ?? category}
            </p>
            <div className="flex flex-wrap gap-2">
              {items.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggle(p.id)}
                  className={`rounded-full border px-3 py-1 text-sm transition ${
                    selected.includes(p.id) ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        ))}

        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Add your own job board</p>
          <div className="flex gap-2">
            <Input placeholder="https://jobs.somevc.com/jobs" value={customUrl} onChange={(e) => setCustomUrl(e.target.value)} />
            <Button variant="outline" onClick={addCustom} disabled={!customUrl.trim()}>
              <Plus className="h-4 w-4" /> Add
            </Button>
          </div>
          {customUrls.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {customUrls.map((u) => (
                <span key={u} className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-xs">
                  {new URL(u).hostname}
                  <button type="button" aria-label="Remove" onClick={() => setCustomUrls((c) => c.filter((x) => x !== u))}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Job type and experience</p>
          <JobFilterBar />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={start} disabled={!canSearch}>
            {status?.running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            {status?.running ? 'Searching…' : 'Search selected boards'}
          </Button>
          {status?.running && (
            <Button variant="outline" onClick={() => void stopDiscovery().then(refresh)}>
              <Square className="h-4 w-4" /> Stop
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Boards are opened one at a time with short pauses, like a person browsing. If a board needs you to sign in or pass a
          check, its tab stays open — do that, then search again.
        </p>
      </Card>

      {status && status.platforms.length > 0 && (
        <Card className="space-y-2 p-5">
          <h2 className="text-sm font-semibold">Last search: “{status.query || 'all roles'}”</h2>
          {status.platforms.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{p.name}</span>
              <span className="flex items-center gap-2">
                {p.message && <span className="text-xs text-muted-foreground">{p.message}</span>}
                <Badge tone={STATE_TONE[p.state]}>
                  {p.state === 'DONE' ? `${p.found} found` : p.state.replace('_', ' ').toLowerCase()}
                </Badge>
              </span>
            </div>
          ))}
        </Card>
      )}

      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            Saved in this browser ({jobs.length})
            {typeFiltered.length !== jobs.length && <span className="ml-2 font-normal text-muted-foreground">showing {typeFiltered.length} that fit your filter</span>}
          </h2>
          <div className="flex gap-2">
            <Input className="w-56" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <Button
              variant="outline"
              disabled={jobs.length === 0}
              onClick={() => {
                if (window.confirm('Remove all saved listings from this browser?')) void clearDiscovery().then(refresh);
              }}
            >
              <Trash2 className="h-4 w-4" /> Clear
            </Button>
          </div>
        </div>

        {visibleJobs.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No listings yet — pick boards and search.</p>
        ) : (
          <ul className="divide-y divide-border">
            {visibleJobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <a href={safeHref(j.url) ?? '#'} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">
                    {j.title}
                  </a>
                  <p className="text-xs text-muted-foreground">
                    {[j.company, j.location].filter(Boolean).join(' · ') || 'Company not detected'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <JobLevelLabel job={{ ...j, minExperience: j.minExperience, maxExperience: j.maxExperience }} className="text-xs" />
                  <Badge>{j.platformName}</Badge>
                  <Button size="sm" variant="outline" disabled={importingId === j.id} onClick={() => void addToQueue(j)}>
                    {importingId === j.id ? <Loader2 className="h-3 w-3 animate-spin" /> : null} Add to queue
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <QueueResumeModal
        open={queueJobs.length > 0}
        jobs={queueJobs}
        onClose={() => setQueueJobs([])}
        onSuccess={({ message }) => {
          setQueueJobs([]);
          setNotice(message);
        }}
      />
      {notice && <Card className="border-emerald-500/40 p-4 text-sm">{notice}</Card>}
    </div>
  );
}
