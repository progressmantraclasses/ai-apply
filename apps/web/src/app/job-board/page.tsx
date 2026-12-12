'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookmarkPlus,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Flame,
  ListPlus,
  MapPin,
  Search,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { CandidateProfileDto, CustomQuestionField, JobDto } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { CustomQuestionFormRenderer } from '@/components/recruiter-form-builder';
import { ApplyResumePicker } from '@/components/resume-assistant';
import { Badge, Button, Card, Input, Skeleton } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface BoardJobItem extends JobDto {
  source?: { name: string; sourceType: string };
}

interface JobBoardResponse {
  items: BoardJobItem[];
  total: number;
  page: number;
  limit: number;
  stats: {
    activeBoardTotal: number;
    communityLiveTotal: number;
    closingSoonTotal: number;
  };
  facets: {
    atsPlatforms: Array<{ platform: string; count: number }>;
  };
}

export default function JobBoardPage() {
  return (
    <AppGate>
      <JobBoardContent />
    </AppGate>
  );
}

function getDeadlineBadge(expiresAt?: string | null): {
  label: string;
  tone: 'red' | 'amber' | 'green' | 'neutral';
  subtext: string | null;
} {
  if (!expiresAt) {
    return { label: 'Active Opening', tone: 'green', subtext: null };
  }
  const dt = new Date(expiresAt);
  const diffMs = dt.getTime() - Date.now();
  if (diffMs <= 0) {
    return { label: 'Expired', tone: 'red', subtext: null };
  }
  const hours = Math.ceil(diffMs / (1000 * 60 * 60));
  const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  const formatted = dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  if (hours <= 48) {
    return { label: `Closing in ${hours}h`, tone: 'red', subtext: `Apply by ${formatted}` };
  }
  if (days <= 5) {
    return { label: `Closing in ${days}d`, tone: 'amber', subtext: `Apply by ${formatted}` };
  }
  return { label: `${days}d left`, tone: 'green', subtext: `Apply by ${formatted}` };
}

function JobBoardContent() {
  const queryClient = useQueryClient();

  const [feed, setFeed] = useState<'ALL' | 'COMMUNITY'>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [atsPlatform, setAtsPlatform] = useState('');
  const [location, setLocation] = useState('');
  const [workMode, setWorkMode] = useState('');
  const [employmentType, setEmploymentType] = useState('');
  const [closingWindow, setClosingWindow] = useState<'ALL' | '3D' | '7D'>('ALL');
  const [sort, setSort] = useState<'newest' | 'popular' | 'closing_soon'>('newest');
  const [page, setPage] = useState(1);

  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});
  const [selectedForQueue, setSelectedForQueue] = useState<string[]>([]);
  const [queueResumeMode, setQueueResumeMode] = useState<'DEFAULT' | 'TAILORED'>('DEFAULT');
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});
  const [applyingJob, setApplyingJob] = useState<BoardJobItem | null>(null);
  const [answerValues, setAnswerValues] = useState<Record<string, string>>({});
  const [answerErrors, setAnswerErrors] = useState<Record<string, string>>({});
  const [applyResumeId, setApplyResumeId] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  useEffect(() => {
    setPage(1);
  }, [feed, q, atsPlatform, location, workMode, employmentType, closingWindow, sort]);

  const { data, isLoading } = useQuery({
    queryKey: [
      'job-board',
      feed,
      q,
      atsPlatform,
      location,
      workMode,
      employmentType,
      closingWindow,
      sort,
      page,
    ],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', '18');
      params.set('sort', sort);
      if (feed === 'COMMUNITY') params.set('feed', 'COMMUNITY');
      if (q) params.set('q', q);
      if (atsPlatform) params.set('atsPlatform', atsPlatform);
      if (location) params.set('location', location);
      if (workMode) params.set('workMode', workMode);
      if (employmentType) params.set('employmentType', employmentType);
      if (closingWindow !== 'ALL') params.set('closingWindow', closingWindow);
      return apiFetch<JobBoardResponse>(`/jobs/board?${params.toString()}`);
    },
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles'),
  });

  const saveMutation = useMutation({
    mutationFn: async (jobId: string) => {
      const profile = profiles.find((p) => p.isDefault) ?? profiles[0];
      if (!profile) {
        throw new Error('Create a Candidate Profile first so we can link your application.');
      }
      return apiFetch('/applications', {
        method: 'POST',
        body: JSON.stringify({ jobId, profileId: profile.id, status: 'SAVED' }),
      });
    },
    onSuccess: (_res, jobId) => {
      setSavedIds((prev) => ({ ...prev, [jobId]: true }));
      setFeedback({ tone: 'green', text: 'Saved job to your Applications Tracker.' });
      void queryClient.invalidateQueries({ queryKey: ['applications'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to save job.',
      });
    },
  });

  const applyPlatformMutation = useMutation({
    mutationFn: ({
      jobId,
      answers,
      resumeId,
    }: {
      jobId: string;
      answers?: Array<{ questionId: string; question: string; questionType: string; answer: string }>;
      resumeId?: string;
    }) =>
      apiFetch(`/jobs/${jobId}/apply-on-platform`, {
        method: 'POST',
        body: JSON.stringify({ ...(answers ? { answers } : {}), ...(resumeId ? { resumeId } : {}) }),
      }),
    onSuccess: (_res, vars) => {
      setAppliedIds((prev) => ({ ...prev, [vars.jobId]: true }));
      setApplyingJob(null);
      setAnswerValues({});
      setAnswerErrors({});
      setFeedback({
        tone: 'green',
        text: 'Applied directly on ApplyPilot with your profile, resume, and answers!',
      });
      void queryClient.invalidateQueries({ queryKey: ['applications'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['job-board'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Platform application failed.',
      });
    },
  });

  const enqueueJobsMutation = useMutation({
    mutationFn: (payload: { jobIds: string[]; resumeMode: 'DEFAULT' | 'TAILORED' }) =>
      apiFetch<{ addedCount: number }>('/auto-apply/queue', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res, vars) => {
      setQueuedIds((prev) => {
        const next = { ...prev };
        for (const id of vars.jobIds) next[id] = true;
        return next;
      });
      setSelectedForQueue([]);
      setFeedback({
        tone: 'green',
        text: `Added ${res.addedCount} job${res.addedCount === 1 ? '' : 's'} to Auto-Apply Queue (${vars.resumeMode === 'TAILORED' ? 'Tailored PDF mode' : 'Default resume mode'}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['auto-apply-queue'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Failed to queue job(s).',
      });
    },
  });

  const toggleJobSelection = (jobId: string) => {
    setSelectedForQueue((prev) =>
      prev.includes(jobId) ? prev.filter((id) => id !== jobId) : [...prev, jobId],
    );
  };

  const handlePlatformApplyClick = (job: BoardJobItem) => {
    // Always open the apply dialog so the candidate can pick, check or tailor the resume for this specific job.
    setApplyingJob(job);
    setAnswerValues({});
    setAnswerErrors({});
    setApplyResumeId('');
  };

  const submitCustomApplyForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyingJob) return;
    const questions = Array.isArray(applyingJob.customQuestions)
      ? (applyingJob.customQuestions as CustomQuestionField[])
      : [];
    const errs: Record<string, string> = {};
    for (const q of questions) {
      const val = (answerValues[q.id] || '').trim();
      if (q.required && !val) {
        errs[q.id] = 'This question is required.';
      } else if (q.type === 'LINK' && val && !/^https?:\/\//i.test(val)) {
        errs[q.id] = 'Enter a valid URL starting with http(s)://';
      }
    }
    if (Object.keys(errs).length > 0) {
      setAnswerErrors(errs);
      return;
    }

    applyPlatformMutation.mutate({
      jobId: applyingJob.id,
      resumeId: applyResumeId || undefined,
      answers: questions.map((q) => ({
        questionId: q.id,
        question: q.label,
        questionType: q.type,
        answer: (answerValues[q.id] || '').trim(),
      })),
    });
  };

  const hasFilters = Boolean(
    q || atsPlatform || location || workMode || employmentType || closingWindow !== 'ALL',
  );

  const resetFilters = () => {
    setSearchInput('');
    setQ('');
    setAtsPlatform('');
    setLocation('');
    setWorkMode('');
    setEmploymentType('');
    setClosingWindow('ALL');
    setSort('newest');
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const knownPlatforms = Array.from(
    new Set([
      ...(data?.facets?.atsPlatforms.map((f) => f.platform) ?? []),
      'LINKEDIN',
      'INTERNSHALA',
      'WORKDAY',
      'GREENHOUSE',
      'LEVER',
      'NAUKRI',
      'UNSTOP',
      'SUPERSET',
    ]),
  );

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <Card className="border-primary/25 bg-gradient-to-r from-primary/10 via-card to-card p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2">
              <Flame className="h-5 w-5 text-primary" />
              <h1 className="text-2xl font-bold tracking-tight">Live Job Board</h1>
              <Badge tone="green">Auto-Expires Deadlines</Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              Active openings captured automatically whenever users fill application forms via the ApplyPilot Extension—kept visible until the apply deadline passes, then auto-removed.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 sm:gap-4 shrink-0">
            <div className="rounded-xl border border-border bg-card/90 px-4 py-3 text-center">
              <p className="text-[11px] font-medium text-muted-foreground">Active Jobs</p>
              <p className="mt-0.5 text-xl font-bold tabular-nums">
                {data?.stats?.activeBoardTotal ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card/90 px-4 py-3 text-center">
              <p className="text-[11px] font-medium text-muted-foreground">Extension Fills</p>
              <p className="mt-0.5 text-xl font-bold tabular-nums text-primary">
                {data?.stats?.communityLiveTotal ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card/90 px-4 py-3 text-center">
              <p className="text-[11px] font-medium text-muted-foreground">Closing &le; 3d</p>
              <p className="mt-0.5 text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {data?.stats?.closingSoonTotal ?? 0}
              </p>
            </div>
          </div>
        </div>
      </Card>

      {feedback && (
        <div
          className={
            feedback.tone === 'green'
              ? 'rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300'
              : 'rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300'
          }
        >
          {feedback.text}
        </div>
      )}

      {/* Feed Tabs + Filter Controls */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-border bg-muted p-1">
            <button
              type="button"
              onClick={() => setFeed('ALL')}
              className={
                feed === 'ALL'
                  ? 'rounded-md bg-card px-4 py-1.5 text-xs font-semibold text-foreground shadow-sm'
                  : 'rounded-md px-4 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground'
              }
            >
              All Active Openings ({data?.stats?.activeBoardTotal ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setFeed('COMMUNITY')}
              className={
                feed === 'COMMUNITY'
                  ? 'flex items-center gap-1.5 rounded-md bg-card px-4 py-1.5 text-xs font-semibold text-foreground shadow-sm'
                  : 'flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground'
              }
            >
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              Extension Live Fills ({data?.stats?.communityLiveTotal ?? 0})
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">Sort:</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className="h-9 rounded-lg border border-border bg-background px-3 text-xs font-medium"
            >
              <option value="newest">Newest Added</option>
              <option value="popular">Most Filled by Community</option>
              <option value="closing_soon">Closing Soonest</option>
            </select>
          </div>
        </div>

        {/* Search + Dropdown Filters */}
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setQ(searchInput.trim());
            }}
            className="flex gap-2 lg:col-span-2"
          >
            <div className="relative flex-1">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search role, company, or skill..."
                className="pl-9"
              />
            </div>
            <Button type="submit" variant="secondary">
              Search
            </Button>
          </form>

          <select
            value={atsPlatform}
            onChange={(e) => setAtsPlatform(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">All Platforms</option>
            {knownPlatforms.map((plat) => (
              <option key={plat} value={plat}>
                {plat}
              </option>
            ))}
          </select>

          <Input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Location (e.g. Bengaluru, Remote)"
          />

          <select
            value={workMode}
            onChange={(e) => setWorkMode(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">Work Mode: All</option>
            <option value="Remote">Remote</option>
            <option value="Hybrid">Hybrid</option>
            <option value="On-site">On-site</option>
          </select>

          <select
            value={employmentType}
            onChange={(e) => setEmploymentType(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">Job Type: All</option>
            <option value="Internship">Internship</option>
            <option value="Full-time">Full-time</option>
            <option value="Part-time">Part-time</option>
            <option value="Contract">Contract</option>
          </select>
        </div>

        {/* Quick Filter Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground mr-1">Deadline:</span>
            {(
              [
                { id: 'ALL', label: 'All Active' },
                { id: '3D', label: 'Closing ≤ 3 Days' },
                { id: '7D', label: 'Closing ≤ 7 Days' },
              ] as const
            ).map((opt) => (
              <Button
                key={opt.id}
                size="sm"
                variant={closingWindow === opt.id ? 'primary' : 'outline'}
                onClick={() => setClosingWindow(opt.id)}
              >
                {opt.label}
              </Button>
            ))}

            <span className="mx-1 text-border">|</span>
            {['Remote', 'Bengaluru', 'Delhi', 'Mumbai'].map((city) => (
              <button
                key={city}
                type="button"
                onClick={() => setLocation(location === city ? '' : city)}
                className={
                  location === city
                    ? 'rounded-full border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary'
                    : 'rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground'
                }
              >
                {city}
              </button>
            ))}
          </div>

          {hasFilters && (
            <Button size="sm" variant="ghost" onClick={resetFilters}>
              <X className="h-3.5 w-3.5" />
              Clear Filters
            </Button>
          )}
        </div>
      </Card>

      {/* Bulk Auto-Apply Queue Bar when jobs selected */}
      {selectedForQueue.length > 0 && (
        <Card className="p-3 flex flex-wrap items-center justify-between gap-3 border-primary/40 bg-primary/5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="blue">{selectedForQueue.length} selected</Badge>
            <select
              value={queueResumeMode}
              onChange={(e) => setQueueResumeMode(e.target.value as 'DEFAULT' | 'TAILORED')}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs"
            >
              <option value="DEFAULT">Auto / Default Resume</option>
              <option value="TAILORED">Customize Resume per Job (AI PDF)</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSelectedForQueue([])}>
              Clear
            </Button>
            <Button
              size="sm"
              disabled={enqueueJobsMutation.isPending}
              onClick={() =>
                enqueueJobsMutation.mutate({
                  jobIds: selectedForQueue,
                  resumeMode: queueResumeMode,
                })
              }
            >
              <Zap className="h-3.5 w-3.5" />
              Add Selected to Auto-Apply Queue
            </Button>
          </div>
        </Card>
      )}

      {/* Listings Grid */}
      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-52 w-full" />
          ))}
        </div>
      ) : !data?.items?.length ? (
        <Card className="p-10 text-center space-y-2">
          <Briefcase className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="font-semibold">No active jobs match these filters</p>
          <p className="text-sm text-muted-foreground">
            Clear filters or fill any job form with the ApplyPilot Extension—it will appear here automatically while open!
          </p>
          {hasFilters && (
            <div className="pt-2">
              <Button size="sm" variant="outline" onClick={resetFilters}>
                Reset All Filters
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.items.map((job) => {
            const deadline = getDeadlineBadge(job.expiresAt);
            const platformLabel = job.atsPlatform || job.source?.sourceType || 'WEB';
            const fillCount = job.communityFillCount ?? 0;

            return (
              <Card
                key={job.id}
                className="flex flex-col justify-between p-5 transition hover:border-primary/40 hover:shadow-md"
              >
                <div className="space-y-3">
                  {/* Top Meta Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={selectedForQueue.includes(job.id)}
                        onChange={() => toggleJobSelection(job.id)}
                        aria-label={`Select ${job.title} for Auto-Apply`}
                        className="h-4 w-4 rounded border-border cursor-pointer"
                      />
                      <Badge tone="blue">{platformLabel}</Badge>
                      {fillCount > 0 && (
                        <Badge tone="green">
                          <Users className="mr-1 h-3 w-3" />
                          {fillCount} {fillCount === 1 ? 'applicant filled' : 'applicants filled'}
                        </Badge>
                      )}
                    </div>
                    <Badge tone={deadline.tone}>
                      <CalendarClock className="mr-1 h-3 w-3" />
                      {deadline.label}
                    </Badge>
                  </div>

                  {/* Role & Company */}
                  <div>
                    <h2 className="text-lg font-bold tracking-tight text-foreground leading-snug">
                      {job.title}
                    </h2>
                    <p className="text-sm font-medium text-muted-foreground">{job.companyName}</p>
                  </div>

                  {/* Attributes */}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {job.location && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1">
                        <MapPin className="h-3 w-3" />
                        {job.location}
                      </span>
                    )}
                    {job.workMode && (
                      <span className="rounded-md bg-muted px-2 py-1">{job.workMode}</span>
                    )}
                    {job.employmentType && (
                      <span className="rounded-md bg-muted px-2 py-1">{job.employmentType}</span>
                    )}
                    {job.salaryMin || job.salaryMax ? (
                      <span className="rounded-md bg-emerald-500/10 px-2 py-1 font-medium text-emerald-600 dark:text-emerald-400">
                        {job.currency || 'INR'} {job.salaryMin ? job.salaryMin.toLocaleString('en-IN') : ''}
                        {job.salaryMax ? `–${job.salaryMax.toLocaleString('en-IN')}` : '+'} / mo
                      </span>
                    ) : null}
                    {job.applicationMode === 'OUR_PLATFORM' ? (
                      <Badge tone="green">
                        Apply on ApplyPilot
                        {Array.isArray(job.customQuestions) && job.customQuestions.length > 0
                          ? ` · ${job.customQuestions.length} Qs`
                          : ''}
                      </Badge>
                    ) : null}
                  </div>

                  {/* Short Description */}
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {job.description}
                  </p>
                </div>

                {/* Footer Actions */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <span className="text-[11px] text-muted-foreground">
                    {deadline.subtext || `Added ${new Date(job.createdAt).toLocaleDateString('en-IN')}`}
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={enqueueJobsMutation.isPending || Boolean(queuedIds[job.id])}
                      onClick={() =>
                        enqueueJobsMutation.mutate({
                          jobIds: [job.id],
                          resumeMode: queueResumeMode,
                        })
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
                          Queue
                        </>
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saveMutation.isPending || Boolean(savedIds[job.id])}
                      onClick={() => saveMutation.mutate(job.id)}
                    >
                      {savedIds[job.id] ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          Saved
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="h-3.5 w-3.5" />
                          Save
                        </>
                      )}
                    </Button>
                    {job.applicationMode === 'OUR_PLATFORM' ? (
                      <Button
                        size="sm"
                        disabled={applyPlatformMutation.isPending || Boolean(appliedIds[job.id])}
                        onClick={() => handlePlatformApplyClick(job)}
                      >
                        {appliedIds[job.id] ? 'Applied ✓' : 'Apply on ApplyPilot'}
                      </Button>
                    ) : (
                      <a
                        href={job.applicationUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition hover:opacity-90"
                      >
                        Apply on Portal
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border pt-4 text-xs">
          <Button
            size="sm"
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            ← Previous
          </Button>
          <span className="text-muted-foreground">
            Page {page} of {totalPages} ({data?.total ?? 0} active jobs)
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next →
          </Button>
        </div>
      )}

      {/* Interactive Recruiter Screening Form Modal */}
      {applyingJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <Card className="max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
              <div>
                <Badge tone="green" className="mb-1">Apply on ApplyPilot</Badge>
                <h3 className="text-lg font-bold">{applyingJob.title}</h3>
                <p className="text-xs text-muted-foreground">
                  {applyingJob.companyName} · Your profile and the resume you pick below will be attached.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApplyingJob(null)}
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={submitCustomApplyForm} className="space-y-4">
              <ApplyResumePicker jobId={applyingJob.id} value={applyResumeId} onChange={setApplyResumeId} />
              <CustomQuestionFormRenderer
                questions={(applyingJob.customQuestions ?? []) as CustomQuestionField[]}
                values={answerValues}
                onChange={(qId, val) => {
                  setAnswerValues((prev) => ({ ...prev, [qId]: val }));
                  setAnswerErrors((prev) => {
                    const next = { ...prev };
                    delete next[qId];
                    return next;
                  });
                }}
                errors={answerErrors}
              />

              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <Button type="button" variant="outline" onClick={() => setApplyingJob(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={applyPlatformMutation.isPending}>
                  {applyPlatformMutation.isPending ? 'Submitting...' : 'Submit Application'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
