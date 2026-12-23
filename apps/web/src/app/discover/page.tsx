'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ListPlus, Zap } from 'lucide-react';
import type { CandidateProfileDto, JobDto } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { QueueResumeModal, type QueueTargetJob } from '@/components/queue-resume-modal';
import { Badge, Button, Card, Input, Skeleton } from '@/components/ui';
import { JobFilterBar, JobLevelLabel } from '@/components/job-filter-bar';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';
import { appendJobFilter, useJobFilter } from '@/lib/job-filter';
import { useDebounced } from '@/lib/use-debounced';

export default function DiscoverJobsPage() {
  return (
    <AppGate>
      <DiscoverJobsContent />
    </AppGate>
  );
}

function DiscoverJobsContent() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const searchTerm = useDebounced(search.trim());
  const [sourceFilter, setSourceFilter] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [boardSource, setBoardSource] = useState<'GREENHOUSE' | 'LEVER' | 'ASHBY'>('GREENHOUSE');
  const [boardToken, setBoardToken] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [selectedJobs, setSelectedJobs] = useState<string[]>([]);
  const { filter: jobFilter } = useJobFilter();
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});
  const [queueModalJobs, setQueueModalJobs] = useState<QueueTargetJob[]>([]);

  const { data, isLoading } = useQuery({
    queryKey: ['jobs', searchTerm, sourceFilter, jobFilter],
    placeholderData: keepPreviousData,
    staleTime: 20_000,
    queryFn: () => {
      const params = new URLSearchParams();
      if (searchTerm) params.set('q', searchTerm);
      if (sourceFilter) params.set('sourceType', sourceFilter);
      appendJobFilter(params, jobFilter);
      return apiFetch<{ items: Array<JobDto & { source?: { sourceType: string } }>; total: number }>(
        `/jobs?${params.toString()}`,
      );
    },
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles'),
    staleTime: 60_000,
  });

  const importMutation = useMutation({
    mutationFn: () =>
      apiFetch<JobDto>('/jobs/import-url', {
        method: 'POST',
        body: JSON.stringify({ url: importUrl }),
      }),
    onSuccess: (job) => {
      setImportUrl('');
      setFeedback(`Imported "${job.title}" at ${job.companyName}. Choose resume to queue & apply if desired.`);
      setQueueModalJobs([{ id: job.id, title: job.title, companyName: job.companyName }]);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
    onError: (err) => setFeedback(err instanceof Error ? err.message : 'Failed to import URL'),
  });

  const syncMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ syncedCount: number }>('/jobs/sync', {
        method: 'POST',
        body: JSON.stringify({ sourceType: boardSource, boardToken }),
      }),
    onSuccess: (res) => {
      setBoardToken('');
      setFeedback(`Synced ${res.syncedCount} jobs from ${boardSource}`);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
    onError: (err) => setFeedback(err instanceof Error ? err.message : 'Board sync failed'),
  });

  const saveAppMutation = useMutation({
    mutationFn: async (jobId: string) => {
      const profile = profiles.find((p) => p.isDefault) ?? profiles[0];
      if (!profile) throw new Error('Create a Candidate Profile first');
      return apiFetch('/applications', {
        method: 'POST',
        body: JSON.stringify({ jobId, profileId: profile.id, status: 'SAVED' }),
      });
    },
    onSuccess: () => {
      setFeedback('Job saved to Applications tracker.');
      void queryClient.invalidateQueries({ queryKey: ['applications'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    },
    onError: (err) => setFeedback(err instanceof Error ? err.message : 'Could not save application'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Discover Jobs</h1>
        <p className="text-sm text-muted-foreground">
          Search normalized jobs, import any job URL, or sync public Greenhouse / Lever / Ashby boards.
        </p>
      </div>

      {feedback && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm">
          <span>{feedback}</span>
          <Link href="/auto-apply" className="text-xs font-semibold text-primary hover:underline">
            View Auto-Apply Queue →
          </Link>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-semibold">Import Job by URL</h2>
          <div className="flex gap-2">
            <Input
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              placeholder="https://boards.greenhouse.io/company/jobs/12345"
            />
            <Button
              onClick={() => importMutation.mutate()}
              disabled={!importUrl || importMutation.isPending}
            >
              {importMutation.isPending ? 'Importing...' : 'Import'}
            </Button>
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-semibold">Sync Public ATS Board</h2>
          <div className="flex gap-2">
            <select
              value={boardSource}
              onChange={(e) => setBoardSource(e.target.value as 'GREENHOUSE' | 'LEVER' | 'ASHBY')}
              className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
            >
              <option value="GREENHOUSE">Greenhouse</option>
              <option value="LEVER">Lever</option>
              <option value="ASHBY">Ashby</option>
            </select>
            <Input
              value={boardToken}
              onChange={(e) => setBoardToken(e.target.value)}
              placeholder="Board token (e.g. stripe, vercel)"
            />
            <Button
              onClick={() => syncMutation.mutate()}
              disabled={!boardToken || syncMutation.isPending}
            >
              {syncMutation.isPending ? 'Syncing...' : 'Sync'}
            </Button>
          </div>
        </Card>
      </div>

      <Card className="p-4 flex flex-wrap gap-3 items-center">
        <Input
          className="max-w-sm"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search title, company, or keywords..."
        />
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
        >
          <option value="">All Sources</option>
          <option value="GREENHOUSE">Greenhouse</option>
          <option value="LEVER">Lever</option>
          <option value="ASHBY">Ashby</option>
          <option value="WORKDAY">Workday</option>
          <option value="LINKEDIN">LinkedIn</option>
          <option value="MANUAL">Manual</option>
        </select>
        <span className="text-xs text-muted-foreground ml-auto">
          {data?.total ?? 0} jobs indexed
        </span>
        <div className="w-full border-t border-border pt-3">
          <JobFilterBar profileYears={profiles.find((p) => p.isDefault)?.experienceYears ?? profiles[0]?.experienceYears ?? null} />
        </div>
      </Card>

      {selectedJobs.length > 0 && (
        <Card className="p-3 flex flex-wrap items-center justify-between gap-3 border-primary/40 bg-primary/5">
          <div className="flex items-center gap-2 text-sm">
            <Badge tone="blue">{selectedJobs.length} selected</Badge>
            <span className="text-xs text-muted-foreground">
              Click Next to choose customized ATS resume or available resume &amp; start applying.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSelectedJobs([])}>
              Clear
            </Button>
            <Button
              size="sm"
              onClick={() => {
                const picked = (data?.items ?? [])
                  .filter((j) => selectedJobs.includes(j.id))
                  .map((j) => ({ id: j.id, title: j.title, companyName: j.companyName }));
                if (picked.length > 0) setQueueModalJobs(picked);
              }}
            >
              <Zap className="h-3.5 w-3.5" />
              Add Selected to Queue ({selectedJobs.length})
            </Button>
          </div>
        </Card>
      )}

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : !data?.items?.length ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          No jobs match your filters yet. Import a job URL or sync a public ATS board above.
        </Card>
      ) : (
        <div className="grid gap-4">
          {data.items.map((job) => (
            <Card key={job.id} className="p-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selectedJobs.includes(job.id)}
                    onChange={() =>
                      setSelectedJobs((prev) =>
                        prev.includes(job.id) ? prev.filter((id) => id !== job.id) : [...prev, job.id],
                      )
                    }
                    aria-label={`Select ${job.title} for Auto-Apply Queue`}
                    className="h-4 w-4 rounded border-border cursor-pointer"
                  />
                  <h3 className="font-semibold text-base">{job.title}</h3>
                  <Badge tone="blue">{job.source?.sourceType ?? job.sourcePlatform}</Badge>
                  {job.workMode && <Badge>{job.workMode}</Badge>}
                  <JobLevelLabel job={job} className="text-xs" />
                </div>
                <p className="text-sm text-muted-foreground">
                  {job.companyName} {job.location ? `• ${job.location}` : ''}
                </p>
                <p className="text-xs text-muted-foreground line-clamp-2">{job.description}</p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <Button
                  size="sm"
                  variant={queuedIds[job.id] ? 'outline' : 'secondary'}
                  onClick={() =>
                    setQueueModalJobs([{ id: job.id, title: job.title, companyName: job.companyName }])
                  }
                >
                  {queuedIds[job.id] ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                      Queued
                    </>
                  ) : (
                    <>
                      <ListPlus className="h-3.5 w-3.5" />
                      Add to Queue
                    </>
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => saveAppMutation.mutate(job.id)}
                >
                  Save to Tracker
                </Button>
                <a href={safeHref(job.applicationUrl) ?? '#'} target="_blank" rel="noopener noreferrer">
                  <Button size="sm">Open Posting</Button>
                </a>
              </div>
            </Card>
          ))}
        </div>
      )}

      <QueueResumeModal
        open={queueModalJobs.length > 0}
        jobs={queueModalJobs}
        onClose={() => setQueueModalJobs([])}
        onSuccess={({ message }) => {
          setQueuedIds((prev) => {
            const next = { ...prev };
            for (const j of queueModalJobs) next[j.id] = true;
            return next;
          });
          setSelectedJobs([]);
          setFeedback(message);
        }}
      />
    </div>
  );
}
