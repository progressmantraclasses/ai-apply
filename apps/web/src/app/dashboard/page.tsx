'use client';

import { ProfileStrengthCard } from '@/components/career-widgets';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AppGate } from '@/components/app-gate';
import { AutoApplyPanel } from '@/components/auto-apply-panel';
import { OnboardingWizard } from '@/components/onboarding-wizard';
import { Badge, Button, Card, Skeleton } from '@/components/ui';
import { useAuth } from '@/components/providers';
import { JobFilterBar, JobLevelLabel } from '@/components/job-filter-bar';
import { QueueResumeModal, type QueueTargetJob } from '@/components/queue-resume-modal';
import type { CandidateProfileDto, JobDto } from '@applypilot/shared-types';
import { apiFetch } from '@/lib/api';
import { appendJobFilter, useJobFilter } from '@/lib/job-filter';

interface OverviewResponse {
  totalJobsDiscovered: number;
  jobsMatched: number;
  applicationsSubmitted: number;
  interviews: number;
  offers: number;
  recentActivity: Array<{
    id: string;
    eventType: string;
    createdAt: string;
    application?: { job?: { title: string; companyName: string } };
  }>;
}

export default function OverviewPage() {
  return (
    <AppGate>
      <OverviewContent />
    </AppGate>
  );
}

function OverviewContent() {
  const router = useRouter();
  const { user, settings } = useAuth();
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const { filter, active: filterActive } = useJobFilter();
  const [queueJobs, setQueueJobs] = useState<QueueTargetJob[]>([]);
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (user?.role === 'RECRUITER') {
      router.replace('/recruiter');
    }
  }, [router, user?.role]);

  useEffect(() => {
    if (!user?.id || typeof window === 'undefined') return;
    setOnboardingDismissed(
      localStorage.getItem(`applypilot_onboarding_dismissed_${user.id}`) === '1',
    );
  }, [user?.id]);

  const setDismissed = (next: boolean) => {
    setOnboardingDismissed(next);
    if (user?.id && typeof window !== 'undefined') {
      if (next) localStorage.setItem(`applypilot_onboarding_dismissed_${user.id}`, '1');
      else localStorage.removeItem(`applypilot_onboarding_dismissed_${user.id}`);
    }
  };

  const { data: overview, isLoading } = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiFetch<OverviewResponse>('/applications/overview'),
  });

  const { data: recommendations = [] } = useQuery({
    queryKey: ['recommendations', filter],
    queryFn: () =>
      apiFetch<
        Array<{
          job: { id: string; title: string; companyName: string; location?: string };
          match: { matchScore: number; matchedSkills: string[]; missingSkills: string[] };
        }>
      >(`/matching/recommendations?${appendJobFilter(new URLSearchParams(), filter).toString()}`),
  });

  const { data: profiles = [] } = useQuery({ queryKey: ['profiles'], queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles') });
  const profileYears = (profiles.find((p) => p.isDefault) ?? profiles[0])?.experienceYears ?? null;

  const { data: matchingJobs, isLoading: jobsLoading } = useQuery({
    queryKey: ['dashboard-jobs', filter],
    queryFn: () => {
      const params = appendJobFilter(new URLSearchParams({ limit: '6', sort: 'newest' }), filter);
      return apiFetch<{ items: JobDto[]; total: number }>(`/jobs?${params.toString()}`);
    },
  });

  const stats = [
    { label: 'Total Jobs Discovered', value: overview?.totalJobsDiscovered ?? 0 },
    { label: 'Jobs Matched', value: overview?.jobsMatched ?? 0 },
    { label: 'Applications Submitted', value: overview?.applicationsSubmitted ?? 0 },
    { label: 'Interviews', value: overview?.interviews ?? 0 },
    { label: 'Offers', value: overview?.offers ?? 0 },
  ];

  if (user?.role === 'RECRUITER') {
    return (
      <div className="py-12 text-center text-sm text-muted-foreground">
        Redirecting to your Recruiter Portal...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Welcome back, {user?.email}. Control center for your job discovery and ATS workflows.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="blue">Mode: {settings?.automationMode ?? 'APPROVAL'}</Badge>
          <Link href="/pricing">
            <Badge tone={user?.activePlanCode && user.activePlanCode !== 'FREE' ? 'green' : 'amber'}>
              Plan: {user?.activePlanCode ?? 'FREE'}
            </Badge>
          </Link>
          {onboardingDismissed && (
            <Button variant="outline" size="sm" onClick={() => setDismissed(false)}>
              Setup Guide
            </Button>
          )}
          <Link href="/settings">
            <Button variant="outline" size="sm">
              API Keys ({settings?.preferences?.aiKeySummary?.hasAnyCustomKey ? 'Connected ✓' : 'Add Key'})
            </Button>
          </Link>
          <Link href="/job-board">
            <Button size="sm">Live Job Board →</Button>
          </Link>
          <Link href="/discover">
            <Button variant="outline" size="sm">Import / Sync</Button>
          </Link>
        </div>
      </div>

      <ProfileStrengthCard />

      <OnboardingWizard
        dismissed={onboardingDismissed}
        onDismiss={() => setDismissed(true)}
      />

      <Card className="p-5 flex flex-wrap items-center justify-between gap-4 border-primary/25 bg-primary/5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="font-semibold text-base">AI Engine & Personal API Keys (BYOK)</h2>
            <Badge tone={settings?.preferences?.aiKeySummary?.hasAnyCustomKey ? 'green' : 'amber'}>
              {settings?.preferences?.aiKeySummary?.hasAnyCustomKey
                ? 'Personal Key Active'
                : 'No Personal Key Connected'}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Connect your own Google Gemini, Groq, NVIDIA NIM, or OpenAI-compatible API key so all form autofill, dropdown resolution, job matching, and custom answers run on your own credentials.
          </p>
        </div>
        <Link href="/settings">
          <Button size="sm">Manage AI API Keys →</Button>
        </Link>
      </Card>

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <Skeleton key={idx} className="h-24 w-full" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {stats.map((stat) => (
            <Card key={stat.label} className="p-4 space-y-1">
              <p className="text-xs font-medium text-muted-foreground">{stat.label}</p>
              <p className="text-2xl font-semibold">{stat.value}</p>
            </Card>
          ))}
        </div>
      )}

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Find jobs for you</h2>
            <p className="text-xs text-muted-foreground">
              Choose what you are looking for. This filter also applies in Job Board, Discover, Recommended and Startup boards.
            </p>
          </div>
          <Link href="/job-board">
            <Button size="sm" variant="outline">
              Open Job Board
            </Button>
          </Link>
        </div>
        <JobFilterBar profileYears={profileYears} />
        {jobsLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : !matchingJobs?.items.length ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {filterActive
              ? 'No saved jobs match this filter yet. Try fewer filters, or find more in Discover Jobs and Startup & VC Boards.'
              : 'No jobs saved yet. Import or sync jobs in Discover Jobs to see them here.'}
          </p>
        ) : (
          <div className="divide-y divide-border">
            {matchingJobs.items.map((job) => (
              <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{job.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {job.companyName}
                    {job.location ? ` \u2022 ${job.location}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <JobLevelLabel job={job} />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={queuedIds[job.id]}
                    onClick={() => setQueueJobs([{ id: job.id, title: job.title, companyName: job.companyName }])}
                  >
                    {queuedIds[job.id] ? 'Queued' : 'Add to queue'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {matchingJobs && matchingJobs.total > matchingJobs.items.length && (
          <p className="text-xs text-muted-foreground">Showing {matchingJobs.items.length} of {matchingJobs.total}. <Link href="/job-board" className="text-primary hover:underline">See all</Link></p>
        )}
      </Card>

      <QueueResumeModal
        open={queueJobs.length > 0}
        jobs={queueJobs}
        onClose={() => setQueueJobs([])}
        onSuccess={() => {
          setQueuedIds((prev) => ({ ...prev, ...Object.fromEntries(queueJobs.map((j) => [j.id, true])) }));
          setQueueJobs([]);
        }}
      />

      {/* Browser Auto-Apply Queue Section directly on Dashboard */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Browser Auto-Apply Queue</h2>
            <p className="text-xs text-muted-foreground">
              Add jobs below and autofill them all at once directly in your Chrome browser.
            </p>
          </div>
          <Link href="/auto-apply">
            <Button size="sm" variant="outline">
              Open Full Queue
            </Button>
          </Link>
        </div>
        <AutoApplyPanel compact />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Top Recommended Jobs</h2>
            <Link href="/recommended" className="text-xs text-primary hover:underline">
              View all
            </Link>
          </div>
          {recommendations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Complete your candidate profile or sync jobs in Discover Jobs to view ranked matches.
            </p>
          ) : (
            <div className="space-y-3">
              {recommendations.slice(0, 4).map(({ job, match }) => (
                <div
                  key={job.id}
                  className="flex items-center justify-between rounded-lg border border-border p-3"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-sm truncate">{job.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {job.companyName} {job.location ? `• ${job.location}` : ''}
                    </p>
                  </div>
                  <Badge tone={match.matchScore >= 75 ? 'green' : 'amber'}>
                    {match.matchScore}% Match
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Recent Activity</h2>
            <Link href="/applications" className="text-xs text-primary hover:underline">
              Tracker
            </Link>
          </div>
          {!overview?.recentActivity?.length ? (
            <p className="text-sm text-muted-foreground">
              No application activity yet. Save or shortlist a job to start tracking.
            </p>
          ) : (
            <div className="space-y-3">
              {overview.recentActivity.slice(0, 5).map((ev) => (
                <div key={ev.id} className="flex items-center justify-between text-sm border-b border-border pb-2 last:border-0">
                  <div>
                    <p className="font-medium">{ev.eventType.replace(/_/g, ' ')}</p>
                    <p className="text-xs text-muted-foreground">
                      {ev.application?.job?.title} — {ev.application?.job?.companyName}
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {new Date(ev.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
