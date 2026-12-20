'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import type { MatchReason } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { Badge, Card, Skeleton } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';

interface Insights {
  applied: number;
  responses: number;
  interviews: number;
  offers: number;
  rejected: number;
  responseRate: number | null;
  headline: string;
  tips: string[];
  byJobType: Array<{ jobType: string; applied: number; responses: number; responseRate: number | null }>;
}
interface FollowUp {
  title: string;
  companyName: string;
  daysSince: number;
  draft: string;
}
interface CalendarEvent {
  date: string;
  kind: string;
  title: string;
  detail?: string;
}
interface Roadmap {
  analysedJobs: number;
  skills: Array<{ skill: string; jobsAsking: number; share: number; estimatedWeeks: number; firstStep: string; resources: Array<{ label: string; url: string }> }>;
}
interface TopPick {
  jobId: string;
  title: string;
  companyName: string;
  location: string | null;
  matchScore: number;
  reasons: MatchReason[];
}

export default function InsightsPage() {
  return (
    <AppGate>
      <InsightsContent />
    </AppGate>
  );
}

function InsightsContent() {
  const insights = useQuery({ queryKey: ['career-insights'], queryFn: () => apiFetch<Insights>('/career/insights') });
  const followUps = useQuery({ queryKey: ['career-followups'], queryFn: () => apiFetch<FollowUp[]>('/career/follow-ups') });
  const calendar = useQuery({ queryKey: ['career-calendar'], queryFn: () => apiFetch<CalendarEvent[]>('/career/calendar') });
  const roadmap = useQuery({ queryKey: ['career-roadmap'], queryFn: () => apiFetch<Roadmap>('/career/roadmap') });
  const picks = useQuery({ queryKey: ['career-top-picks'], queryFn: () => apiFetch<TopPick[]>('/career/top-picks') });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Insights</h1>
        <p className="text-sm text-muted-foreground">Your best jobs today, how your applications are doing, what to follow up, and which skills to learn next.</p>
      </div>

      <Card className="p-5 space-y-3">
        <h2 className="text-base font-semibold">Today&apos;s top picks</h2>
        {picks.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : !picks.data?.length ? (
          <p className="text-sm text-muted-foreground">No picks yet. Add skills, target roles and cities to your profile.</p>
        ) : (
          <ul className="divide-y divide-border">
            {picks.data.map((p) => (
              <li key={p.jobId} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{p.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {p.companyName} {p.location ? `• ${p.location}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={p.matchScore >= 75 ? 'green' : p.matchScore >= 50 ? 'amber' : 'red'}>{p.matchScore}%</Badge>
                  <Link href={`/apply-pack?jobId=${p.jobId}`} className="text-xs font-medium text-primary underline">
                    Apply Pack
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-5 space-y-3">
        <h2 className="text-base font-semibold">This week</h2>
        {insights.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : insights.data ? (
          <>
            <p className="text-sm">{insights.data.headline}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                ['Applied', insights.data.applied],
                ['Replies', insights.data.responses],
                ['Interviews', insights.data.interviews],
                ['Offers', insights.data.offers],
                ['Reply rate', insights.data.responseRate === null ? '-' : `${insights.data.responseRate}%`],
              ].map(([label, value]) => (
                <div key={label as string} className="rounded-lg bg-muted/50 p-3 text-center">
                  <p className="text-xl font-semibold">{value}</p>
                  <p className="text-xs text-muted-foreground">{label}</p>
                </div>
              ))}
            </div>
            {insights.data.tips.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {insights.data.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            )}
          </>
        ) : null}
      </Card>

      <Card className="p-5 space-y-3">
        <h2 className="text-base font-semibold">Follow-ups due</h2>
        {!followUps.data?.length ? (
          <p className="text-sm text-muted-foreground">Nothing to follow up on right now.</p>
        ) : (
          followUps.data.map((f) => (
            <details key={`${f.title}-${f.companyName}`} className="rounded-lg border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                {f.title} at {f.companyName} <span className="text-xs text-muted-foreground">({f.daysSince} days ago)</span>
              </summary>
              <pre className="mt-2 whitespace-pre-wrap rounded bg-muted/50 p-3 text-sm font-sans">{f.draft}</pre>
            </details>
          ))
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5 space-y-3">
          <h2 className="text-base font-semibold">Calendar</h2>
          {!calendar.data?.length ? (
            <p className="text-sm text-muted-foreground">No dates yet.</p>
          ) : (
            <ul className="space-y-2">
              {calendar.data.slice(0, 12).map((e, i) => (
                <li key={`${e.date}-${i}`} className="text-sm">
                  <span className="font-mono text-xs text-muted-foreground">{e.date}</span> <Badge tone={e.kind === 'INTERVIEW' ? 'green' : e.kind === 'DEADLINE' ? 'red' : e.kind === 'SEASON' ? 'blue' : 'amber'}>{e.kind.replace('_', ' ')}</Badge>
                  <p>{e.title}</p>
                  {e.detail && <p className="text-xs text-muted-foreground">{e.detail}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h2 className="text-base font-semibold">Skills to learn next</h2>
          {roadmap.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : !roadmap.data?.skills.length ? (
            <p className="text-sm text-muted-foreground">No gaps found across your top jobs.</p>
          ) : (
            <ul className="space-y-3">
              {roadmap.data.skills.map((s) => (
                <li key={s.skill} className="text-sm">
                  <p className="font-medium">
                    {s.skill} <span className="text-xs font-normal text-muted-foreground">asked in {s.share}% of your top jobs, about {s.estimatedWeeks} week{s.estimatedWeeks === 1 ? '' : 's'}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{s.firstStep}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {s.resources.map((r) => (
                      <a key={r.url} href={safeHref(r.url) ?? '#'} target="_blank" rel="noopener noreferrer" className="text-xs text-primary underline">
                        {r.label}
                      </a>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
