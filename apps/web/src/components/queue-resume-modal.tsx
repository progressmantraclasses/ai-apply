'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FileText, ListPlus, Sparkles, X, Zap } from 'lucide-react';
import type {
  AutoApplyQueueItemDto,
  AutoApplyResumeMode,
  CandidateProfileDto,
  ResumeDto,
  TailorQuotaDto,
} from '@applypilot/shared-types';
import { Badge, Button, Card } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { pingExtension, startExtensionBatchApply } from '@/lib/extension-bridge';

export interface QueueTargetJob {
  id: string;
  title: string;
  companyName: string;
}

interface QueueResumeModalProps {
  open: boolean;
  jobs: QueueTargetJob[];
  onClose: () => void;
  onSuccess: (info: { addedCount: number; startedBrowser: boolean; message: string }) => void;
}

export function QueueResumeModal({ open, jobs, onClose, onSuccess }: QueueResumeModalProps) {
  const queryClient = useQueryClient();

  const { data: profiles = [] } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles'),
    enabled: open,
  });

  const { data: resumes = [] } = useQuery({
    queryKey: ['resumes'],
    queryFn: () => apiFetch<ResumeDto[]>('/resumes'),
    enabled: open,
  });

  const { data: quota } = useQuery({
    queryKey: ['tailor-quota'],
    queryFn: () => apiFetch<TailorQuotaDto>('/resumes/tailor-quota'),
    enabled: open,
  });

  const [profileId, setProfileId] = useState('');
  const [resumeMode, setResumeMode] = useState<AutoApplyResumeMode>('TAILORED');
  const [selectedResumeId, setSelectedResumeId] = useState('');
  const [fallbackToNormal, setFallbackToNormal] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    if (!profileId && profiles.length > 0) {
      const def = profiles.find((p) => p.isDefault) ?? profiles[0];
      if (def) setProfileId(def.id);
    }
  }, [open, profiles, profileId]);

  useEffect(() => {
    if (!open) return;
    if (!selectedResumeId && resumes.length > 0) {
      const def = resumes.find((r) => r.isDefault) ?? resumes[0];
      if (def) setSelectedResumeId(def.id);
    }
  }, [open, resumes, selectedResumeId]);

  const submitMutation = useMutation({
    mutationFn: async (startImmediately: boolean) => {
      const effectiveMode: AutoApplyResumeMode =
        resumeMode === 'SELECTED' && !selectedResumeId ? 'DEFAULT' : resumeMode;

      const enqueued = await apiFetch<{
        addedCount: number;
        items: AutoApplyQueueItemDto[];
      }>('/auto-apply/queue', {
        method: 'POST',
        body: JSON.stringify({
          jobIds: jobs.map((j) => j.id),
          profileId: profileId || null,
          resumeMode: effectiveMode,
          resumeId:
            effectiveMode === 'DEFAULT'
              ? null
              : selectedResumeId || null,
        }),
      });

      const targetItemIds = enqueued.items
        .filter((i) => jobs.some((j) => j.id === i.jobId) && i.status === 'QUEUED')
        .map((i) => i.id);

      let startedBrowser = false;
      let msg = `Added ${enqueued.addedCount} job${enqueued.addedCount === 1 ? '' : 's'} to your Auto-Apply Queue.`;

      if (startImmediately) {
        const ping = await pingExtension();
        if (ping.connected) {
          await startExtensionBatchApply({
            itemIds: targetItemIds.length ? targetItemIds : undefined,
            fallbackToNormal,
            openTabsInBackground: true,
          });
          startedBrowser = true;
          msg = `Added ${enqueued.addedCount} job${enqueued.addedCount === 1 ? '' : 's'} & started browser autofill! Keep Chrome open while tabs fill.`;
        } else {
          msg = `Added ${enqueued.addedCount} job(s) to Queue. Chrome extension was not detected on this page — reload chrome://extensions & start from Dashboard / Auto-Apply Queue.`;
        }
      }

      return { addedCount: enqueued.addedCount, startedBrowser, message: msg };
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['auto-apply-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['tailor-quota'] });
      onSuccess(res);
      onClose();
    },
    onError: (err) => {
      setLocalError(err instanceof Error ? err.message : 'Failed to queue job(s)');
    },
  });

  if (!open || jobs.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Choose resume for Auto-Apply Queue"
    >
      <Card className="w-full max-w-lg p-5 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div>
            <h2 className="text-base font-semibold">
              {jobs.length === 1
                ? `Queue "${jobs[0].title}" @ ${jobs[0].companyName}`
                : `Queue ${jobs.length} Selected Jobs`}
            </h2>
            <p className="text-xs text-muted-foreground">
              Choose whether to generate a customized ATS resume or select from your existing resumes, then click Done.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {localError && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {localError}
          </div>
        )}

        {/* Candidate Profile */}
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            Candidate Profile
          </label>
          <select
            value={profileId}
            onChange={(e) => setProfileId(e.target.value)}
            className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.fullName} {p.isDefault ? '(Default)' : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Resume Option Picker */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Resume Option</span>
            {quota && (
              <Badge tone={quota.isUnlimited ? 'green' : quota.upgradeRequired ? 'red' : 'blue'}>
                {quota.isUnlimited
                  ? `Pro Unlimited (${quota.usedToday} today)`
                  : `${quota.remaining ?? 0}/${quota.dailyLimit ?? 1} tailored job${(quota.dailyLimit ?? 1) === 1 ? '' : 's'} left today`}
              </Badge>
            )}
          </div>

          <label
            className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition ${
              resumeMode === 'TAILORED' ? 'border-primary bg-primary/5' : 'border-border'
            }`}
          >
            <input
              type="radio"
              name="queue-resume-mode"
              checked={resumeMode === 'TAILORED'}
              onChange={() => setResumeMode('TAILORED')}
              className="mt-0.5"
            />
            <div className="text-xs space-y-0.5">
              <div className="font-semibold flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Customize ATS Resume per Job (AI Tailored PDF)
              </div>
              <p className="text-muted-foreground">
                Rewrites & optimizes keywords from your selected base resume specifically for each job description.
              </p>
            </div>
          </label>

          <label
            className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition ${
              resumeMode === 'SELECTED' ? 'border-primary bg-primary/5' : 'border-border'
            }`}
          >
            <input
              type="radio"
              name="queue-resume-mode"
              checked={resumeMode === 'SELECTED'}
              onChange={() => setResumeMode('SELECTED')}
              className="mt-0.5"
            />
            <div className="text-xs space-y-1.5 flex-1">
              <div className="font-semibold flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5" />
                Select from Available Resumes
              </div>
              {resumes.length > 0 ? (
                <select
                  value={selectedResumeId}
                  onChange={(e) => {
                    setSelectedResumeId(e.target.value);
                    setResumeMode('SELECTED');
                  }}
                  className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.kind === 'TAILORED' ? '[Tailored] ' : ''}
                      {r.fileName} {r.isDefault ? '(Default)' : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-muted-foreground">
                  No uploaded resumes yet —{' '}
                  <Link href="/resumes" className="text-primary underline">
                    upload one
                  </Link>{' '}
                  or choose Default below.
                </p>
              )}
            </div>
          </label>

          <label
            className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition ${
              resumeMode === 'DEFAULT' ? 'border-primary bg-primary/5' : 'border-border'
            }`}
          >
            <input
              type="radio"
              name="queue-resume-mode"
              checked={resumeMode === 'DEFAULT'}
              onChange={() => setResumeMode('DEFAULT')}
              className="mt-0.5"
            />
            <div className="text-xs space-y-0.5">
              <div className="font-semibold">Normal / Default Resume (Automatic)</div>
              <p className="text-muted-foreground">
                Automatically uses your default resume if uploaded, otherwise fills directly from your Candidate Profile.
              </p>
            </div>
          </label>
        </div>

        {resumeMode === 'TAILORED' && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
            {resumes.length > 0 && (
              <div>
                <label className="block font-medium text-muted-foreground mb-1">
                  Base Resume to Customize From
                </label>
                <select
                  value={selectedResumeId}
                  onChange={(e) => setSelectedResumeId(e.target.value)}
                  className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.fileName} {r.isDefault ? '(Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <label className="inline-flex items-center gap-2 text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={fallbackToNormal}
                onChange={(e) => setFallbackToNormal(e.target.checked)}
              />
              When the daily limit is reached, continue with the normal resume (otherwise pause and ask to upgrade)
            </label>

            {quota?.upgradeRequired && (
              <div className="flex items-center justify-between gap-2 text-amber-700 dark:text-amber-300 pt-1">
                <span className="inline-flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Daily tailoring limit reached on {quota.planCode} ({quota.usedToday}/{quota.dailyLimit ?? 1}).
                </span>
                <Link href="/pricing" className="font-semibold underline shrink-0">
                  Upgrade to Pro
                </Link>
              </div>
            )}
          </div>
        )}

        <p className="text-[11px] text-muted-foreground">
          Note: If an application site shows a CAPTCHA or sign-in prompt, ApplyJobs pauses that tab as &ldquo;Needs Your Input&rdquo; so you can complete it manually in Chrome and continues with the rest of your queue.
        </p>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={submitMutation.isPending}>
            Cancel
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={submitMutation.isPending}
            onClick={() => submitMutation.mutate(false)}
          >
            <ListPlus className="h-3.5 w-3.5" />
            Add to Queue
          </Button>
          <Button
            size="sm"
            disabled={submitMutation.isPending}
            onClick={() => submitMutation.mutate(true)}
          >
            <Zap className="h-3.5 w-3.5" />
            {submitMutation.isPending ? 'Starting…' : 'Done · Add & Start Applying'}
          </Button>
        </div>
      </Card>
    </div>
  );
}
