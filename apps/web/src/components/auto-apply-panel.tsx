'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Chrome,
  ExternalLink,
  FileText,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AutoApplyQueueItemDto,
  AutoApplyQueueStatus,
  AutoApplyResumeMode,
  CandidateProfileDto,
  JobDto,
  ResumeDto,
  TailorQuotaDto,
} from '@applypilot/shared-types';
import { Badge, Button, Card, Input, Skeleton } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';
import {
  getExtensionBatchStatus,
  pingExtension,
  startExtensionBatchApply,
  stopExtensionBatchApply,
  subscribeExtensionBatchProgress,
  type ExtensionBatchStatus,
} from '@/lib/extension-bridge';

interface QueueListResponse {
  items: AutoApplyQueueItemDto[];
  quota: TailorQuotaDto;
  stats: {
    total: number;
    queued: number;
    running: number;
    filled: number;
    needsUser: number;
    applied: number;
    failed: number;
    skipped: number;
  };
}

const STATUS_BADGE: Record<
  AutoApplyQueueStatus,
  { label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'neutral' }
> = {
  QUEUED: { label: 'Queued', tone: 'blue' },
  RUNNING: { label: 'Running in browser…', tone: 'amber' },
  FILLED: { label: 'Filled ✓ Review & Submit', tone: 'green' },
  NEEDS_USER: { label: 'Needs Your Input', tone: 'amber' },
  APPLIED: { label: 'Applied ✓', tone: 'green' },
  FAILED: { label: 'Failed', tone: 'red' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
};

export function AutoApplyPanel({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient();

  const [urlsText, setUrlsText] = useState('');
  const [selectedJobIdToAdd, setSelectedJobIdToAdd] = useState('');
  const [defaultProfileId, setDefaultProfileId] = useState('');
  const [resumeMode, setResumeMode] = useState<AutoApplyResumeMode>('DEFAULT');
  const [selectedResumeId, setSelectedResumeId] = useState('');
  const [fallbackToNormal, setFallbackToNormal] = useState(true);
  const [feedback, setFeedback] = useState<{ tone: 'green' | 'red' | 'amber'; text: string } | null>(null);

  const [extConnected, setExtConnected] = useState<boolean | null>(null);
  const [batchStatus, setBatchStatus] = useState<ExtensionBatchStatus | null>(null);

  const { data: queueData, isLoading } = useQuery({
    queryKey: ['auto-apply-queue'],
    queryFn: () => apiFetch<QueueListResponse>('/auto-apply/queue'),
    refetchInterval: batchStatus?.running ? 2500 : false,
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles'),
  });

  const { data: resumes = [] } = useQuery({
    queryKey: ['resumes'],
    queryFn: () => apiFetch<ResumeDto[]>('/resumes'),
  });

  const { data: jobsRes } = useQuery({
    queryKey: ['jobs-for-queue'],
    queryFn: () => apiFetch<{ items: JobDto[] }>('/jobs?limit=30'),
  });

  useEffect(() => {
    if (!defaultProfileId && profiles.length > 0) {
      const def = profiles.find((p) => p.isDefault) ?? profiles[0];
      if (def) setDefaultProfileId(def.id);
    }
  }, [profiles, defaultProfileId]);

  useEffect(() => {
    if (!selectedResumeId && resumes.length > 0) {
      const def = resumes.find((r) => r.isDefault) ?? resumes[0];
      if (def) setSelectedResumeId(def.id);
    }
  }, [resumes, selectedResumeId]);

  const checkExtension = async () => {
    const ping = await pingExtension();
    setExtConnected(ping.connected);
    if (ping.connected) {
      const status = await getExtensionBatchStatus();
      if (status) setBatchStatus(status);
    }
  };

  useEffect(() => {
    void checkExtension();
    const timer = window.setTimeout(() => {
      void checkExtension();
    }, 1200);
    const unsub = subscribeExtensionBatchProgress((status) => {
      setBatchStatus(status);
      void queryClient.invalidateQueries({ queryKey: ['auto-apply-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    });
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, [queryClient]);

  const enqueueMutation = useMutation({
    mutationFn: (payload: {
      jobIds?: string[];
      urls?: string[];
      profileId?: string | null;
      resumeMode: AutoApplyResumeMode;
      resumeId?: string | null;
    }) =>
      apiFetch<QueueListResponse & { addedCount: number }>('/auto-apply/queue', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setUrlsText('');
      setSelectedJobIdToAdd('');
      setFeedback({
        tone: 'green',
        text: `Added ${res.addedCount} job${res.addedCount === 1 ? '' : 's'} to your Auto-Apply Queue.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['auto-apply-queue'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Could not add jobs to queue',
      });
    },
  });

  const updateItemMutation = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: {
        resumeMode?: AutoApplyResumeMode;
        resumeId?: string | null;
        profileId?: string | null;
        status?: AutoApplyQueueStatus;
      };
    }) =>
      apiFetch(`/auto-apply/queue/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auto-apply-queue'] });
    },
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/auto-apply/queue/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auto-apply-queue'] });
    },
  });

  const clearMutation = useMutation({
    mutationFn: (scope: 'completed' | 'all') =>
      apiFetch(`/auto-apply/queue/clear?scope=${scope}`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auto-apply-queue'] });
    },
  });

  const handleAddJobs = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const urls = urlsText
      .split(/\r?\n|,/)
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u));
    const jobIds = selectedJobIdToAdd ? [selectedJobIdToAdd] : [];
    if (urls.length === 0 && jobIds.length === 0) {
      setFeedback({
        tone: 'red',
        text: 'Select a saved/board job or paste at least one valid job URL (starting with http:// or https://).',
      });
      return;
    }

    enqueueMutation.mutate({
      jobIds: jobIds.length ? jobIds : undefined,
      urls: urls.length ? urls : undefined,
      profileId: defaultProfileId || null,
      resumeMode,
      resumeId:
        resumeMode === 'DEFAULT'
          ? null
          : selectedResumeId || null,
    });
  };

  const handleRunAllInBrowser = async () => {
    setFeedback(null);
    const queuedItems = (queueData?.items ?? []).filter((i) => i.status === 'QUEUED');
    if (queuedItems.length === 0) {
      setFeedback({ tone: 'amber', text: 'No QUEUED jobs right now. Add jobs or click Retry on failed/skipped ones.' });
      return;
    }
    const ping = await pingExtension();
    setExtConnected(ping.connected);
    if (!ping.connected) {
      setFeedback({
        tone: 'red',
        text: 'ApplyJobs Chrome Extension is not responding on this tab. Open chrome://extensions, reload ApplyJobs, and refresh this page.',
      });
      return;
    }

    try {
      const status = await startExtensionBatchApply({
        itemIds: queuedItems.map((i) => i.id),
        fallbackToNormal,
        openTabsInBackground: true,
      });
      setBatchStatus(status);
      setFeedback({
        tone: 'green',
        text: `Browser Auto-Apply started for ${queuedItems.length} job${queuedItems.length === 1 ? '' : 's'}. Keep Chrome open while forms fill!`,
      });
      void queryClient.invalidateQueries({ queryKey: ['auto-apply-queue'] });
    } catch (err) {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Failed to start browser batch autofill',
      });
    }
  };

  const handleStopBatch = async () => {
    try {
      const status = await stopExtensionBatchApply();
      setBatchStatus(status);
      setFeedback({ tone: 'amber', text: 'Stopping batch after current step finishes…' });
    } catch (err) {
      setFeedback({ tone: 'red', text: err instanceof Error ? err.message : 'Could not stop batch' });
    }
  };

  const items = queueData?.items ?? [];
  const visibleItems = compact ? items.slice(0, 6) : items;
  const quota = queueData?.quota;
  const stats = queueData?.stats;

  return (
    <div className="space-y-4">
      {/* Status + Plan Quota Header */}
      <div className="grid gap-3 md:grid-cols-2">
        <Card className="p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Chrome className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold">Chrome Browser Runner</p>
              <p className="text-xs text-muted-foreground">
                {extConnected === null
                  ? 'Checking extension bridge…'
                  : extConnected
                    ? 'Extension connected — ready to open & autofill tabs'
                    : 'Extension not detected — reload chrome://extensions & refresh'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={extConnected ? 'green' : 'red'}>
              {extConnected ? 'Connected ✓' : 'Offline'}
            </Badge>
            <Button size="sm" variant="ghost" onClick={() => void checkExtension()} title="Re-check extension">
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </Card>

        <Card className="p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold">
                Tailored Resume Quota ({quota?.planCode ?? 'FREE'})
              </p>
              <p className="text-xs text-muted-foreground">
                {quota?.isUnlimited
                  ? `Unlimited custom resumes/day (${quota.usedToday} generated today)`
                  : `${quota?.usedToday ?? 0} / ${quota?.dailyLimit ?? 1} job tailored today (${quota?.remaining ?? 1} left, +3 regens/job) · Pro unlocks unlimited`}
              </p>
            </div>
          </div>
          {quota && !quota.isUnlimited ? (
            <Link href="/pricing">
              <Button size="sm" variant={quota.upgradeRequired ? 'primary' : 'outline'}>
                {quota.upgradeRequired ? 'Upgrade to Pro' : 'Go Pro'}
              </Button>
            </Link>
          ) : (
            <Badge tone="green">Pro Unlimited ✓</Badge>
          )}
        </Card>
      </div>

      {/* Quota Limit Reached Warning */}
      {quota?.upgradeRequired && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Daily free tailored resume limit reached ({quota.dailyLimit ?? 1}/day).</strong> You can still regenerate that job up to 3 times, use your{' '}
              <strong>Normal Resume</strong>, or upgrade to <strong>Pro / Max</strong> for unlimited tailoring.
            </span>
          </div>
          <Link href="/pricing">
            <Button size="sm">Upgrade to Pro</Button>
          </Link>
        </div>
      )}

      {feedback && (
        <div
          className={
            feedback.tone === 'green'
              ? 'rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-300'
              : feedback.tone === 'amber'
                ? 'rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-700 dark:text-amber-300'
                : 'rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-sm text-red-700 dark:text-red-300'
          }
        >
          {feedback.text}
        </div>
      )}

      {/* Add Jobs Form */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-semibold text-sm">Add Jobs to Auto-Apply Queue</h3>
            <p className="text-xs text-muted-foreground">
              Paste job URLs or pick saved/board jobs, choose resume preference (optional), and launch batch autofill.
            </p>
          </div>
          {compact && (
            <Link href="/auto-apply" className="text-xs font-medium text-primary hover:underline">
              Full Queue Hub →
            </Link>
          )}
        </div>

        <form onSubmit={handleAddJobs} className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                Paste Job URL(s) (one per line)
              </label>
              <textarea
                value={urlsText}
                onChange={(e) => setUrlsText(e.target.value)}
                rows={compact ? 2 : 3}
                placeholder={'https://boards.greenhouse.io/company/jobs/12345\nhttps://www.linkedin.com/jobs/view/...'}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div className="space-y-2.5">
              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Or pick from synced / discovered jobs
                </label>
                <select
                  value={selectedJobIdToAdd}
                  onChange={(e) => setSelectedJobIdToAdd(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-xs"
                >
                  <option value="">-- Select a job (optional) --</option>
                  {(jobsRes?.items ?? []).map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title} — {j.companyName} ({j.atsPlatform || 'WEB'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Profile</label>
                  <select
                    value={defaultProfileId}
                    onChange={(e) => setDefaultProfileId(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2 text-xs"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.fullName} {p.isDefault ? '(Default)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Resume Mode</label>
                  <select
                    value={resumeMode}
                    onChange={(e) => setResumeMode(e.target.value as AutoApplyResumeMode)}
                    className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2 text-xs"
                  >
                    <option value="DEFAULT">Auto / Default Resume</option>
                    <option value="SELECTED">Use Selected Resume</option>
                    <option value="TAILORED">Customize per Job (AI PDF)</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {resumeMode !== 'DEFAULT' && resumes.length > 0 && (
                <select
                  value={selectedResumeId}
                  onChange={(e) => setSelectedResumeId(e.target.value)}
                  className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
                >
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.kind === 'TAILORED' ? '[Tailored] ' : ''}
                      {r.fileName} {r.isDefault ? '(Default)' : ''}
                    </option>
                  ))}
                </select>
              )}

              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={fallbackToNormal}
                  onChange={(e) => setFallbackToNormal(e.target.checked)}
                />
                Use Normal Resume if 5/day tailored limit hits (otherwise ask Upgrade)
              </label>
            </div>

            <Button type="submit" size="sm" disabled={enqueueMutation.isPending}>
              <Plus className="h-3.5 w-3.5" />
              {enqueueMutation.isPending ? 'Adding…' : 'Add to Queue'}
            </Button>
          </div>
        </form>
      </Card>

      {/* Queue Controls & Live Progress */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-sm">
              Queue ({stats?.total ?? 0})
            </span>
            <Badge tone="blue">{stats?.queued ?? 0} Queued</Badge>
            <Badge tone="green">{(stats?.filled ?? 0) + (stats?.applied ?? 0)} Filled / Applied</Badge>
            {(stats?.needsUser ?? 0) > 0 && (
              <Badge tone="amber">{stats?.needsUser} Needs Attention</Badge>
            )}
            {(stats?.failed ?? 0) > 0 && (
              <Badge tone="red">{stats?.failed} Failed</Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(stats?.filled ?? 0) + (stats?.applied ?? 0) + (stats?.failed ?? 0) + (stats?.skipped ?? 0) > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => clearMutation.mutate('completed')}
                disabled={clearMutation.isPending}
              >
                Clear Finished
              </Button>
            )}

            {batchStatus?.running ? (
              <Button size="sm" variant="danger" onClick={() => void handleStopBatch()}>
                <Square className="h-3.5 w-3.5" />
                Stop Batch ({batchStatus.completed}/{batchStatus.total})
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => void handleRunAllInBrowser()}
                disabled={(stats?.queued ?? 0) === 0}
              >
                <Zap className="h-3.5 w-3.5" />
                Auto-Fill All Queued in Browser ({stats?.queued ?? 0})
              </Button>
            )}
          </div>
        </div>

        {batchStatus?.running && (
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between font-medium">
              <span>
                Running {batchStatus.currentIndex + 1} of {batchStatus.total}:{' '}
                <strong>{batchStatus.currentJobLabel || 'Preparing job…'}</strong>
              </span>
              <span>
                {batchStatus.total > 0
                  ? Math.round((batchStatus.completed / batchStatus.total) * 100)
                  : 0}
                %
              </span>
            </div>
            <p className="text-muted-foreground">{batchStatus.currentStep || 'Working in Chrome tab…'}</p>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all"
                style={{
                  width: `${
                    batchStatus.total > 0
                      ? Math.round((batchStatus.completed / batchStatus.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
            Your Auto-Apply Queue is empty. Paste URLs above or add jobs from the Live Job Board.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {visibleItems.map((item) => {
              const badge = STATUS_BADGE[item.status] ?? { label: item.status, tone: 'neutral' as const };
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold truncate">
                        {item.job?.title ?? 'Job'}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        @ {item.job?.companyName ?? 'Company'}
                      </span>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <Badge tone="neutral">{item.job?.atsPlatform || 'WEB'}</Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <FileText className="h-3 w-3" />
                        {item.tailoredResume
                          ? `Tailored: ${item.tailoredResume.fileName}`
                          : item.resumeMode === 'TAILORED'
                            ? item.usedNormalFallback
                              ? `Normal fallback (${item.resume?.fileName ?? 'default'})`
                              : 'Will tailor PDF for this job'
                            : item.resume
                              ? item.resume.fileName
                              : 'Default / Auto resume'}
                      </span>
                      {item.totalFields > 0 && (
                        <span>
                          · {item.filledCount}/{item.totalFields} fields filled
                        </span>
                      )}
                      {item.upgradeSuggested && (
                        <Link href="/pricing" className="text-amber-600 dark:text-amber-400 font-medium hover:underline">
                          · Limit reached — Upgrade to Pro
                        </Link>
                      )}
                    </div>

                    {item.errorMessage && (
                      <p className="text-xs text-red-600 dark:text-red-400">{item.errorMessage}</p>
                    )}
                    {(item.status === 'FAILED' || item.status === 'NEEDS_USER') && <FailureHelp itemId={item.id} />}
                    {Array.isArray(item.missingFields) && item.missingFields.length > 0 && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        Needs manual input: {item.missingFields.join(', ')}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!compact && item.status === 'QUEUED' && (
                      <select
                        value={item.resumeMode}
                        onChange={(e) =>
                          updateItemMutation.mutate({
                            id: item.id,
                            patch: { resumeMode: e.target.value as AutoApplyResumeMode },
                          })
                        }
                        className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                        aria-label="Resume mode for queued job"
                      >
                        <option value="DEFAULT">Auto / Default</option>
                        <option value="SELECTED">Selected Resume</option>
                        <option value="TAILORED">Tailor PDF</option>
                      </select>
                    )}

                    {(item.status === 'FAILED' || item.status === 'NEEDS_USER' || item.status === 'SKIPPED') && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          updateItemMutation.mutate({ id: item.id, patch: { status: 'QUEUED' } })
                        }
                        title="Re-queue"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Retry
                      </Button>
                    )}

                    {item.status === 'FILLED' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          updateItemMutation.mutate({ id: item.id, patch: { status: 'APPLIED' } })
                        }
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        Mark Applied
                      </Button>
                    )}

                    {item.job?.applicationUrl && (
                      <a
                        href={safeHref(item.tabUrl || item.job.applicationUrl) ?? '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs hover:bg-muted"
                        title="Open job tab"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}

                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => removeMutation.mutate(item.id)}
                      title="Remove from queue"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {compact && items.length > 6 && (
          <div className="pt-1 text-right">
            <Link href="/auto-apply" className="text-xs font-medium text-primary hover:underline">
              View all {items.length} queued jobs →
            </Link>
          </div>
        )}
      </Card>
    </div>
  );
}


interface Diagnosis {
  reason: string;
  advice: string;
  action: string;
  retryable: boolean;
  job?: { applicationUrl: string } | null;
}

/** Plain-language reason a queue item failed and what to do next. Loads only when opened. */
function FailureHelp({ itemId }: { itemId: string }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['queue-diagnosis', itemId],
    enabled: open,
    queryFn: () => apiFetch<Diagnosis>(`/career/queue/${itemId}/diagnosis`),
  });
  return (
    <details onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)} className="text-xs">
      <summary className="cursor-pointer font-medium text-muted-foreground">Why did this fail?</summary>
      {data ? (
        <div className="mt-1 space-y-1 rounded border border-border bg-muted/40 p-2">
          <p className="font-medium">{data.reason}</p>
          <p className="text-muted-foreground">{data.advice}</p>
          {safeHref(data.job?.applicationUrl) && (
            <a href={safeHref(data.job?.applicationUrl)} target="_blank" rel="noopener noreferrer" className="text-primary underline">
              Open the application page
            </a>
          )}
        </div>
      ) : (
        <p className="mt-1 text-muted-foreground">Checking...</p>
      )}
    </details>
  );
}
