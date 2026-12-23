'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ExternalLink, ListPlus } from 'lucide-react';
import type { MatchReason, ResumeDto } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { AtsScorePanel } from '@/components/resume-assistant';
import { Badge, Button, Card, Skeleton } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { safeHref, UUID_REGEX } from '@/lib/safe-url';

interface ApplyPack {
  job: { id: string; title: string; companyName: string; location: string | null; applicationUrl: string };
  match: { matchScore: number; confidence: string; reasons: MatchReason[]; resumeGaps: Array<{ skill: string; suggestion: string }> };
  resume: { resumeId: string | null; reason: string; score: number };
  coverLetter: { id: string; text: string } | null;
  coverLetterError: string | null;
  answers: Array<{ question: string; answer: string | null; field: string }>;
  needsInput: string[];
  eligibility: { verdict: string; summary: string; checks: Array<{ label: string; status: string; detail: string }> };
  duplicate: { level: string; message: string | null };
  warnings: string[];
  queued: boolean;
  checklist: string[];
}
interface Prep {
  title: string;
  company: string;
  focusSkills: string[];
  questions: Array<{ category: string; question: string; tip: string }>;
  checklist: string[];
}
interface Referral {
  searches: Array<{ label: string; url: string }>;
  messageTemplate: string;
}

export default function ApplyPackPage() {
  return (
    <AppGate>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ApplyPackContent />
      </Suspense>
    </AppGate>
  );
}

function ApplyPackContent() {
  const rawJobId = useSearchParams().get('jobId');
  const jobId = rawJobId && UUID_REGEX.test(rawJobId) ? rawJobId : null;
  const encodedJobId = jobId ? encodeURIComponent(jobId) : '';
  const [tab, setTab] = useState<'pack' | 'prep' | 'referral'>('pack');

  const pack = useMutation({
    mutationFn: (opts: { queue: boolean }) =>
      apiFetch<ApplyPack>(`/career/jobs/${encodedJobId}/apply-pack`, { method: 'POST', body: JSON.stringify({ coverLetter: true, queue: opts.queue }) }),
  });
  const prep = useQuery({ queryKey: ['prep', jobId], enabled: Boolean(jobId) && tab === 'prep', queryFn: () => apiFetch<Prep>(`/career/jobs/${encodedJobId}/interview-prep`) });
  const referral = useQuery({ queryKey: ['referral', jobId], enabled: Boolean(jobId) && tab === 'referral', queryFn: () => apiFetch<Referral>(`/career/jobs/${encodedJobId}/referral`) });

  // The rule-based ATS check is ready at once, so it is shown while the letter is being written.
  const resumes = useQuery({ queryKey: ['resumes'], enabled: Boolean(jobId) && tab === 'pack', queryFn: () => apiFetch<ResumeDto[]>('/resumes') });
  const mainResume = resumes.data?.find((r) => r.isDefault && r.parsedData) ?? resumes.data?.find((r) => r.parsedData);

  if (!jobId) {
    return (
      <Card className="p-8 text-center text-sm text-muted-foreground">
        Pick a job from <Link href="/recommended" className="text-primary underline">Recommended Jobs</Link> to build its Apply Pack.
      </Card>
    );
  }

  const data = pack.data;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Apply Pack</h1>
        <p className="text-sm text-muted-foreground">
          The right resume, a cover letter, your standard answers and safety checks in one place. Nothing is submitted until you do it yourself.
        </p>
      </div>

      <div className="flex gap-2" role="tablist">
        {(['pack', 'prep', 'referral'] as const).map((t) => (
          <Button key={t} size="sm" variant={tab === t ? 'primary' : 'outline'} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t === 'pack' ? 'Apply Pack' : t === 'prep' ? 'Interview Prep' : 'Referral Help'}
          </Button>
        ))}
      </div>

      {tab === 'pack' && (
        <>
          {!data && (
            <Card className="p-6 space-y-3">
              <p className="text-sm">We will pick your best resume, write a cover letter from your real experience, and check eligibility and duplicates.</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => pack.mutate({ queue: false })} disabled={pack.isPending}>
                  {pack.isPending ? 'Building your pack...' : 'Build my Apply Pack'}
                </Button>
              </div>
              {pack.isError && <p className="text-sm text-red-600">{(pack.error as Error).message}</p>}
              {pack.isPending && mainResume && (
                <div className="space-y-2" role="status">
                  <p className="text-xs text-muted-foreground">While your letter is being written, this is how {mainResume.fileName} matches the job:</p>
                  <AtsScorePanel resumeId={mainResume.id} jobId={jobId} />
                </div>
              )}
            </Card>
          )}

          {data && (
            <div className="space-y-4">
              <Card className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">{data.job.title}</h2>
                    <p className="text-sm text-muted-foreground">
                      {data.job.companyName} {data.job.location ? `• ${data.job.location}` : ''}
                    </p>
                  </div>
                  <Badge tone={data.match.matchScore >= 75 ? 'green' : data.match.matchScore >= 50 ? 'amber' : 'red'}>Match {data.match.matchScore}%</Badge>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {data.match.reasons.slice(0, 6).map((r, i) => (
                    <Badge key={i} tone={r.tone === 'good' ? 'green' : r.tone === 'warn' ? 'amber' : 'red'}>
                      {r.text}
                    </Badge>
                  ))}
                </div>
              </Card>

              {data.warnings.length > 0 && (
                <Card className="border-amber-500/40 bg-amber-500/5 p-4 space-y-1" role="alert">
                  {data.warnings.map((w) => (
                    <p key={w} className="flex items-start gap-2 text-sm">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      {w}
                    </p>
                  ))}
                </Card>
              )}

              <Card className="p-5 space-y-2">
                <h3 className="text-sm font-semibold">Resume to send</h3>
                <p className="text-sm text-muted-foreground">{data.resume.resumeId ? data.resume.reason : 'No resume found.'}</p>
                <Link href="/resumes" className="text-xs text-primary underline">
                  Manage resumes or tailor one for this job
                </Link>
              </Card>

              <Card className="p-5 space-y-2">
                <h3 className="text-sm font-semibold">Eligibility</h3>
                <p className="text-sm">
                  <Badge tone={data.eligibility.verdict === 'ELIGIBLE' ? 'green' : data.eligibility.verdict === 'NOT_ELIGIBLE' ? 'red' : 'neutral'}>
                    {data.eligibility.verdict.replace('_', ' ')}
                  </Badge>{' '}
                  <span className="text-muted-foreground">{data.eligibility.summary}</span>
                </p>
                <ul className="space-y-1 text-xs">
                  {data.eligibility.checks.map((c) => (
                    <li key={c.label}>
                      {c.status === 'PASS' ? '✔' : c.status === 'FAIL' ? '✖' : '?'} {c.label} <span className="text-muted-foreground">({c.detail})</span>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card className="p-5 space-y-2">
                <h3 className="text-sm font-semibold">Cover letter</h3>
                {data.coverLetter ? (
                  <>
                    <pre className="whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-sm font-sans">{data.coverLetter.text}</pre>
                    <Link href="/cover-letters" className="text-xs text-primary underline">
                      Edit in Cover Letters
                    </Link>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{data.coverLetterError ?? 'Not generated.'}</p>
                )}
              </Card>

              <Card className="p-5 space-y-2">
                <h3 className="text-sm font-semibold">Your standard answers</h3>
                <ul className="space-y-1 text-sm">
                  {data.answers.map((a) => (
                    <li key={a.field} className="flex flex-wrap justify-between gap-2">
                      <span className="text-muted-foreground">{a.question}</span>
                      {a.answer ? <span className="font-medium">{a.answer}</span> : <Badge tone="amber">Add in profile</Badge>}
                    </li>
                  ))}
                </ul>
              </Card>

              {data.match.resumeGaps.length > 0 && (
                <Card className="p-5 space-y-2">
                  <h3 className="text-sm font-semibold">Skill gaps for this job</h3>
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {data.match.resumeGaps.map((g) => (
                      <li key={g.skill}>
                        <span className="font-medium">{g.skill}:</span> <span className="text-muted-foreground">{g.suggestion}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              <Card className="p-5 space-y-3">
                <h3 className="text-sm font-semibold">Checklist</h3>
                <ul className="space-y-1 text-sm">
                  {data.checklist.map((c) => (
                    <li key={c} className="flex gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      {c}
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2 pt-1">
                  {safeHref(data.job.applicationUrl) && (
                    <a href={safeHref(data.job.applicationUrl)} target="_blank" rel="noopener noreferrer">
                      <Button size="sm">
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open application page
                      </Button>
                    </a>
                  )}
                  <Button size="sm" variant="outline" disabled={data.queued || pack.isPending || data.duplicate.level === 'BLOCK'} onClick={() => pack.mutate({ queue: true })}>
                    <ListPlus className="h-3.5 w-3.5" />
                    {data.queued ? 'Added to queue' : 'Add to auto-apply queue'}
                  </Button>
                </div>
              </Card>
            </div>
          )}
        </>
      )}

      {tab === 'prep' && (
        <Card className="p-5 space-y-4">
          {prep.isLoading && <Skeleton className="h-40 w-full" />}
          {prep.data && (
            <>
              <div>
                <h2 className="text-base font-semibold">
                  {prep.data.title} at {prep.data.company}
                </h2>
                <p className="text-xs text-muted-foreground">Revise first: {prep.data.focusSkills.join(', ') || 'the skills in the job description'}</p>
              </div>
              <ul className="space-y-3">
                {prep.data.questions.map((q, i) => (
                  <li key={i} className="text-sm">
                    <Badge tone="blue">{q.category}</Badge> <span className="font-medium">{q.question}</span>
                    <p className="text-xs text-muted-foreground">Tip: {q.tip}</p>
                  </li>
                ))}
              </ul>
              <div>
                <h3 className="text-sm font-semibold">Before the interview</h3>
                <ul className="list-disc pl-5 text-sm">
                  {prep.data.checklist.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </Card>
      )}

      {tab === 'referral' && (
        <Card className="p-5 space-y-4">
          {referral.isLoading && <Skeleton className="h-32 w-full" />}
          {referral.data && (
            <>
              <p className="text-sm text-muted-foreground">These open LinkedIn searches. Pick a real person and send the note yourself.</p>
              <div className="flex flex-wrap gap-2">
                {referral.data.searches.filter((s) => safeHref(s.url)).map((s) => (
                  <a key={s.url} href={safeHref(s.url)} target="_blank" rel="noopener noreferrer">
                    <Button size="sm" variant="outline">
                      <ExternalLink className="h-3.5 w-3.5" />
                      {s.label}
                    </Button>
                  </a>
                ))}
              </div>
              <pre className="whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-sm font-sans">{referral.data.messageTemplate}</pre>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
