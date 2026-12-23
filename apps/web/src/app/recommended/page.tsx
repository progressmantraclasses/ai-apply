'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, EyeOff, ListPlus, Package, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { CandidateProfileDto, GeneratedAnswerResult, JobDto, JobMatchDto } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { QueueResumeModal, type QueueTargetJob } from '@/components/queue-resume-modal';
import { Badge, Button, Card, Input, Skeleton } from '@/components/ui';
import { JobFilterBar, JobLevelLabel } from '@/components/job-filter-bar';
import { apiFetch } from '@/lib/api';
import { appendJobFilter, useJobFilter } from '@/lib/job-filter';

export default function RecommendedJobsPage() {
  return (
    <AppGate>
      <RecommendedContent />
    </AppGate>
  );
}

function RecommendedContent() {
  const [question, setQuestion] = useState('Why are you a strong fit for this role?');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [answerResult, setAnswerResult] = useState<GeneratedAnswerResult | null>(null);
  const [queueModalJobs, setQueueModalJobs] = useState<QueueTargetJob[]>([]);
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const { filter: jobFilter, active: filterActive } = useJobFilter();
  const queryClient = useQueryClient();
  const feedbackMutation = useMutation({
    mutationFn: ({ jobId, signal }: { jobId: string; signal: 'RELEVANT' | 'NOT_RELEVANT' | 'DISMISSED' }) =>
      apiFetch(`/matching/feedback/${jobId}`, { method: 'POST', body: JSON.stringify({ signal }) }),
    onSuccess: (_d, v) => {
      if (v.signal !== 'RELEVANT') {
        // Take the job off the screen now; the re-ranked list follows from the server.
        queryClient.setQueriesData<Array<{ job: JobDto; match: JobMatchDto }>>({ queryKey: ['recommendations'] }, (old) =>
          Array.isArray(old) ? old.filter((r) => r.job.id !== v.jobId) : old,
        );
        void queryClient.invalidateQueries({ queryKey: ['recommendations'] });
      }
      setFeedback(v.signal === 'RELEVANT' ? 'Thanks. We will show more jobs like this.' : 'Got it. We will hide this and show fewer like it.');
    },
  });

  const { data: recommendations = [], isLoading, isError } = useQuery({
    queryKey: ['recommendations', jobFilter],
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    queryFn: () =>
      apiFetch<Array<{ job: JobDto; match: JobMatchDto }>>(`/matching/recommendations?${appendJobFilter(new URLSearchParams(), jobFilter).toString()}`),
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles'),
    staleTime: 60_000,
  });

  const generateMutation = useMutation({
    mutationFn: async (jobId: string) => {
      const profile = profiles.find((p) => p.isDefault) ?? profiles[0];
      if (!profile) throw new Error('Create a candidate profile first');
      return apiFetch<GeneratedAnswerResult>('/ai/generate-answer', {
        method: 'POST',
        body: JSON.stringify({
          profileId: profile.id,
          jobId,
          question,
        }),
      });
    },
    onSuccess: (res) => setAnswerResult(res),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Recommended Jobs</h1>
        <p className="text-sm text-muted-foreground">
          Ranked by skills, role fit, level, city, freshness and pay. Every score shows why. Use 👍 / 👎 to teach it what you like.
        </p>
      </div>

      <JobFilterBar profileYears={profiles.find((p) => p.isDefault)?.experienceYears ?? profiles[0]?.experienceYears ?? null} />

      {feedback && (
        <div className="rounded-lg border border-border bg-card px-4 py-2.5 text-sm">{feedback}</div>
      )}

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : recommendations.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          {isError
            ? 'Recommendations could not be loaded. Refresh the page to try again.'
            : filterActive
            ? 'No recommendations match this job type / experience filter. Try fewer filters.'
            : 'No recommendations available yet. Ensure you have a Candidate Profile and discovered jobs.'}
        </Card>
      ) : (
        <div className="grid gap-4">
          {recommendations.map(({ job, match }) => (
            <Card key={job.id} className="p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold">{job.title}</h2>
                  <p className="text-sm text-muted-foreground">
                    {job.companyName} {job.location ? `• ${job.location}` : ''}
                  </p>
                  <div className="mt-1 text-xs">
                    <JobLevelLabel job={job} />
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge tone={match.matchScore >= 75 ? 'green' : match.matchScore >= 50 ? 'amber' : 'red'}>
                    Job Match: {match.matchScore}%
                  </Badge>
                  {match.confidence === 'LOW' && <span className="text-[11px] text-muted-foreground">Low confidence (short description)</span>}
                </div>
              </div>

              <p className="text-sm text-muted-foreground">{match.explanation}</p>

              {(match.reasons ?? []).length > 0 && (
                <div className="flex flex-wrap gap-1.5" aria-label="Why this job matches">
                  {(match.reasons ?? []).slice(0, 6).map((r, i) => (
                    <Badge key={`${r.text}-${i}`} tone={r.tone === 'good' ? 'green' : r.tone === 'warn' ? 'amber' : 'red'}>
                      {r.tone === 'good' ? '✔ ' : r.tone === 'bad' ? '✖ ' : '! '}
                      {r.text}
                    </Badge>
                  ))}
                </div>
              )}
              {(match.resumeGaps ?? []).length > 0 && (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer font-medium">How to close the skill gap</summary>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {(match.resumeGaps ?? []).map((g) => (
                      <li key={g.skill}>
                        <span className="font-medium text-foreground">{g.skill}:</span> {g.suggestion}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">Matched Skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(match.matchedSkills ?? []).length ? (
                      match.matchedSkills.map((s) => (
                        <Badge key={s} tone="green">
                          {s}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-xs text-muted-foreground">None matched</span>
                    )}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">Missing Skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(match.missingSkills ?? []).length ? (
                      match.missingSkills.map((s) => (
                        <Badge key={s} tone="amber">
                          {s}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-xs text-muted-foreground">No skill gaps detected</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/apply-pack?jobId=${job.id}`}>
                  <Button size="sm">
                    <Package className="h-3.5 w-3.5" />
                    Apply Pack
                  </Button>
                </Link>
                <Button size="sm" variant="outline" aria-label="Relevant" onClick={() => feedbackMutation.mutate({ jobId: job.id, signal: 'RELEVANT' })}>
                  <ThumbsUp className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="outline" aria-label="Not relevant" onClick={() => feedbackMutation.mutate({ jobId: job.id, signal: 'NOT_RELEVANT' })}>
                  <ThumbsDown className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="ghost" aria-label="Hide this job" onClick={() => feedbackMutation.mutate({ jobId: job.id, signal: 'DISMISSED' })}>
                  <EyeOff className="h-3.5 w-3.5" />
                </Button>
              </div>

              <div className="border-t border-border pt-3 flex flex-wrap items-center gap-2">
                <Input
                  className="max-w-md"
                  value={selectedJobId === job.id ? question : 'Why are you a strong fit for this role?'}
                  onFocus={() => setSelectedJobId(job.id)}
                  onChange={(e) => {
                    setSelectedJobId(job.id);
                    setQuestion(e.target.value);
                  }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSelectedJobId(job.id);
                    generateMutation.mutate(job.id);
                  }}
                >
                  Draft AI Answer
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
                    setQueueModalJobs([{ id: job.id, title: job.title, companyName: job.companyName }])
                  }
                >
                  {queuedIds[job.id] ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Queued
                    </>
                  ) : (
                    <>
                      <ListPlus className="h-3.5 w-3.5" />
                      Add to Queue
                    </>
                  )}
                </Button>
              </div>

              {selectedJobId === job.id && answerResult && (
                <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-xs">AI Draft ({answerResult.confidence})</span>
                    {answerResult.requiresUserInput && (
                      <Badge tone="amber">
                        Missing: {answerResult.missingInformation.join(', ')}
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm">
                    {answerResult.suggestedAnswer ??
                      'Information missing from your profile. Update Candidate Profile rather than fabricating an answer.'}
                  </p>
                </div>
              )}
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
          setFeedback(message);
        }}
      />
    </div>
  );
}
