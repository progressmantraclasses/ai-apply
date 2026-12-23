'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ResumeDto, TailorQuotaDto } from '@applypilot/shared-types';
import { Badge, Button } from '@/components/ui';
import { apiFetch, getStoredTokens } from '@/lib/api';

interface ChecklistItem {
  key: string;
  ok: boolean;
  message: string;
  severity: 'high' | 'medium' | 'low';
}
export interface SuggestionsResponse {
  resumeId: string;
  jobId: string | null;
  checklist: { score: number; items: ChecklistItem[]; missingSkills: string[]; matchedSkills: string[] };
  suggestions: {
    summarySuggestion: string | null;
    skillsToAdd: string[];
    projectIdeas: Array<{ title: string; whatToBuild: string; techStack: string[]; metricsToTrack: string[] }>;
    experienceBullets: Array<{ forRole: string; bullet: string }>;
  } | null;
  aiUsed: boolean;
}
export interface AtsReport {
  score: number;
  hasJd: boolean;
  breakdown: Array<{ key: string; label: string; score: number; max: number; notes: string[] }>;
  keywords: { mustHaveMatched: string[]; mustHaveMissing: string[]; niceMatched: string[]; niceMissing: string[]; coveragePct: number };
  tips: string[];
}
interface TailorResponse {
  resume: ResumeDto;
  changes: Array<{ section: string; label: string; before: string; after: string; reason?: string }>;
  rejected: string[];
  ats?: { before: number; after: number; report: AtsReport };
  /** Asked for by the job but not supported by the resume or profile. Never added to the resume. */
  missingKeywords?: string[];
  /** The saved version was returned because nothing changed; it did not use up a tailoring. */
  cached?: boolean;
}

export async function downloadResumeFile(id: string, fileName: string): Promise<void> {
  const { accessToken } = getStoredTokens();
  const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
  const res = await fetch(`${apiBase}/resumes/${id}/file?download=1`, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
  });
  if (!res.ok) throw new Error('Download failed');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const scoreTone = (n: number): 'green' | 'amber' | 'red' => (n >= 75 ? 'green' : n >= 50 ? 'amber' : 'red');

const atsQuery = (resumeId: string, jobId?: string) => ({
  queryKey: ['ats', resumeId, jobId ?? null],
  queryFn: () => apiFetch<AtsReport>(`/resumes/${resumeId}/ats${jobId ? `?jobId=${jobId}` : ''}`),
  // A saved resume version and a job description do not change: no need to score them again on every visit.
  staleTime: 5 * 60_000,
});

/** Shown the moment tailoring starts: the rule-based score needs no AI, so nobody stares at a spinner. */
function TailoringProgress({ resumeId, jobId }: { resumeId: string; jobId: string }) {
  const { data } = useQuery(atsQuery(resumeId, jobId));
  return (
    <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-xs" role="status" aria-live="polite">
      <p className="font-medium">Rewriting your bullets for this job. This usually takes a few seconds, longer for a long resume.</p>
      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={scoreTone(data.score)}>Before: ATS estimate {data.score}/100</Badge>
            {data.keywords.mustHaveMatched.length > 0 && <span className="text-muted-foreground">Will highlight: {data.keywords.mustHaveMatched.slice(0, 8).join(', ')}</span>}
          </div>
          {data.keywords.mustHaveMissing.length > 0 && <MissingKeywords items={data.keywords.mustHaveMissing} />}
        </>
      )}
    </div>
  );
}

function MissingKeywords({ items }: { items: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted-foreground">This job also asks for (we never add these for you; add them to your profile if true):</span>
      {items.slice(0, 12).map((k) => (
        <Badge key={k} tone="red">
          {k}
        </Badge>
      ))}
    </div>
  );
}

/** Transparent ATS-style estimate: every point is explained, with the keyword gaps and next steps. */
export function AtsScorePanel({ resumeId, jobId }: { resumeId: string; jobId?: string }) {
  const { data, isLoading, isError, error } = useQuery(atsQuery(resumeId, jobId));
  if (isLoading) return <p className="text-xs text-muted-foreground">Scoring...</p>;
  if (isError || !data) return <p className="text-xs text-red-600">{error instanceof Error ? error.message : 'Could not score this resume'}</p>;
  const rows = data.breakdown.filter((b) => b.max > 0);
  return (
    <div className="space-y-2 rounded-lg border border-border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={scoreTone(data.score)}>ATS estimate {data.score}/100</Badge>
        {data.hasJd && <span className="text-muted-foreground">{data.keywords.coveragePct}% of this job&apos;s keywords found</span>}
        {!data.hasJd && <span className="text-muted-foreground">General score. Open it from a job to check keyword match.</span>}
      </div>
      <div className="space-y-1">
        {rows.map((b) => (
          <div key={b.key}>
            <div className="flex justify-between">
              <span>{b.label}</span>
              <span className="text-muted-foreground">
                {Math.round(b.score)}/{b.max}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded bg-muted">
              <div className="h-full bg-primary" style={{ width: `${Math.round((b.score / b.max) * 100)}%` }} />
            </div>
            {b.notes.length > 0 && <p className="mt-0.5 text-muted-foreground">{b.notes.join(' · ')}</p>}
          </div>
        ))}
      </div>
      {data.keywords.mustHaveMissing.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground">Must-have keywords not found:</span>
          {data.keywords.mustHaveMissing.map((k) => (
            <Badge key={k} tone="red">
              {k}
            </Badge>
          ))}
        </div>
      )}
      {data.tips.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4">
          {data.tips.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">An estimate, not a promise: no ATS publishes its exact formula.</p>
    </div>
  );
}

const TEMPLATE_OPTIONS = [
  { value: 'classic', label: 'Classic' },
  { value: 'compact', label: 'Compact' },
  { value: 'modern', label: 'Modern' },
];

/** Re-export a resume as PDF or DOCX in one of three ATS-safe templates, optionally fitted to one page. */
export function ResumeExportButtons({ resumeId }: { resumeId: string }) {
  const [template, setTemplate] = useState('classic');
  const [fit, setFit] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (format: 'pdf' | 'docx') => {
    setBusy(format);
    setErr(null);
    try {
      const { accessToken } = getStoredTokens();
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
      const q = new URLSearchParams({ format, template, ...(fit ? { maxPages: fit } : {}) });
      const res = await fetch(`${apiBase}/resumes/${resumeId}/export?${q}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} });
      if (!res.ok) throw new Error('Export failed');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `resume.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <select className="h-8 rounded-lg border border-border bg-background px-2" value={template} onChange={(e) => setTemplate(e.target.value)}>
        {TEMPLATE_OPTIONS.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </select>
      <select className="h-8 rounded-lg border border-border bg-background px-2" value={fit} onChange={(e) => setFit(e.target.value)}>
        <option value="">Any length</option>
        <option value="1">Fit to 1 page</option>
        <option value="2">Fit to 2 pages</option>
      </select>
      <Button size="sm" variant="outline" type="button" disabled={busy !== null} onClick={() => void run('pdf')}>
        {busy === 'pdf' ? 'Preparing...' : 'Download PDF'}
      </Button>
      <Button size="sm" variant="outline" type="button" disabled={busy !== null} onClick={() => void run('docx')}>
        {busy === 'docx' ? 'Preparing...' : 'Download DOCX'}
      </Button>
      {err && <span className="text-red-600">{err}</span>}
    </div>
  );
}

/** Resume audit + AI suggestions for one resume, optionally compared against one job's JD. */
export function ResumeSuggestionsPanel({ resumeId, jobId }: { resumeId: string; jobId?: string }) {
  const m = useMutation({
    mutationFn: () =>
      apiFetch<SuggestionsResponse>(`/resumes/${resumeId}/suggestions`, {
        method: 'POST',
        body: JSON.stringify(jobId ? { jobId } : {}),
      }),
  });
  // The rule-based checklist arrives right away; the AI suggestions replace it when they are ready.
  const quick = useMutation({
    mutationFn: () =>
      apiFetch<SuggestionsResponse>(`/resumes/${resumeId}/suggestions`, {
        method: 'POST',
        body: JSON.stringify({ ...(jobId ? { jobId } : {}), ai: false }),
      }),
  });
  const data = m.data ?? quick.data;
  const run = () => {
    quick.mutate();
    m.mutate();
  };
  return (
    <div className="space-y-3">
      <AtsScorePanel resumeId={resumeId} jobId={jobId} />
      <Button size="sm" variant="outline" type="button" disabled={m.isPending} onClick={run}>
        {m.isPending ? 'Analyzing...' : jobId ? 'Check resume vs this job' : 'Check resume & get suggestions'}
      </Button>
      {m.isError && <p className="text-xs text-red-600">{m.error instanceof Error ? m.error.message : 'Analysis failed'}</p>}
      {data && (
        <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
          <div className="flex items-center gap-2">
            <Badge tone={scoreTone(data.checklist.score)}>Resume score {data.checklist.score}/100</Badge>
            {m.isPending && <span className="text-xs text-muted-foreground">Writing suggestions...</span>}
            {!m.isPending && !data.aiUsed && <span className="text-xs text-muted-foreground">AI suggestions unavailable (add an API key in Settings)</span>}
          </div>
          <ul className="space-y-1">
            {data.checklist.items.map((i) => (
              <li key={i.key} className={`text-xs ${i.ok ? 'text-muted-foreground' : 'font-medium'}`}>
                {i.ok ? '✓' : '✗'} {i.message}
              </li>
            ))}
          </ul>
          {data.checklist.missingSkills.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Missing for this JD:</span>
              {data.checklist.missingSkills.map((s) => (
                <Badge key={s} tone="red">
                  {s}
                </Badge>
              ))}
            </div>
          )}
          {data.suggestions && (
            <div className="space-y-3 border-t border-border pt-3">
              <p className="text-xs text-muted-foreground">
                Suggestions only. Fill the &lt;placeholders&gt; with your real numbers and add skills only if you truly have them.
              </p>
              {data.suggestions.skillsToAdd.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium">Skills to add if true:</span>
                  {data.suggestions.skillsToAdd.map((s) => (
                    <Badge key={s} tone="blue">
                      {s}
                    </Badge>
                  ))}
                </div>
              )}
              {data.suggestions.projectIdeas.map((p) => (
                <div key={p.title} className="rounded-md bg-muted/40 p-2 text-xs">
                  <p className="font-medium">Project idea: {p.title}</p>
                  <p>{p.whatToBuild}</p>
                  {p.techStack.length > 0 && <p className="text-muted-foreground">Stack: {p.techStack.join(', ')}</p>}
                  {p.metricsToTrack.length > 0 && <p className="text-muted-foreground">Track stats: {p.metricsToTrack.join('; ')}</p>}
                </div>
              ))}
              {data.suggestions.experienceBullets.map((b, i) => (
                <div key={i} className="rounded-md bg-muted/40 p-2 text-xs">
                  <p className="font-medium">Bullet for {b.forRole}</p>
                  <p>{b.bullet}</p>
                </div>
              ))}
              {data.suggestions.summarySuggestion && (
                <div className="rounded-md bg-muted/40 p-2 text-xs">
                  <p className="font-medium">Summary</p>
                  <p>{data.suggestions.summarySuggestion}</p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Resume chooser for applying: pick any version, check it against the JD, or tailor a new version for this job. */
export function ApplyResumePicker({
  jobId,
  value,
  onChange,
}: {
  jobId: string;
  value: string;
  onChange: (resumeId: string) => void;
}) {
  const queryClient = useQueryClient();
  const { data: resumes = [] } = useQuery({ queryKey: ['resumes'], queryFn: () => apiFetch<ResumeDto[]>('/resumes') });
  const { data: quota } = useQuery({
    queryKey: ['tailor-quota', jobId],
    queryFn: () => apiFetch<TailorQuotaDto>(`/resumes/tailor-quota?jobId=${encodeURIComponent(jobId)}`),
  });
  const selected = value || resumes.find((r) => r.isDefault)?.id || resumes[0]?.id || '';
  const [last, setLast] = useState<TailorResponse | null>(null);

  // Tailoring always starts from the original: rewriting an already tailored version again drifts from the facts.
  const picked = resumes.find((r) => r.id === selected);
  const sourceId = picked?.kind === 'TAILORED' && resumes.some((r) => r.id === picked.parentResumeId) ? (picked.parentResumeId as string) : selected;

  const tailor = useMutation({
    mutationFn: () => apiFetch<TailorResponse>(`/resumes/${sourceId}/tailor`, { method: 'POST', body: JSON.stringify({ jobId, regenerate: (quota?.jobTailorCount ?? 0) > 0 }) }),
    onSuccess: (res) => {
      setLast(res);
      onChange(res.resume.id);
      void queryClient.invalidateQueries({ queryKey: ['resumes'] });
      void queryClient.invalidateQueries({ queryKey: ['tailor-quota', jobId] });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['tailor-quota', jobId] });
    },
  });

  if (resumes.length === 0) {
    return <p className="text-xs text-muted-foreground">No resume uploaded yet. Upload one on the Resumes page first.</p>;
  }
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <label className="block text-xs font-medium">
        Resume to attach
        <select
          className="mt-1 w-full rounded-md border border-border bg-background p-2 text-sm"
          value={selected}
          onChange={(e) => onChange(e.target.value)}
        >
          {resumes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.fileName}
              {r.kind && r.kind !== 'ORIGINAL' ? ` (${r.kind.toLowerCase()} v${r.version ?? 1})` : r.isDefault ? ' (default)' : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={tailor.isPending || !selected || Boolean(quota?.upgradeRequired)}
          onClick={() => tailor.mutate()}
        >
          {tailor.isPending
            ? 'Tailoring...'
            : quota?.jobRegenLimitReached
              ? `Max ${quota.jobRegenerationsLimit ?? 3} regenerations reached`
              : quota?.upgradeRequired
                ? `Daily limit reached (${quota.dailyLimit ?? 1}/${quota.dailyLimit ?? 1})`
                : quota && !quota.isUnlimited
                  ? (quota.jobTailorCount ?? 0) > 0
                    ? quota.jobRegenerationsLimit == null
                      ? 'Regenerate tailored resume'
                      : `Regenerate tailored resume (${quota.jobRegenerationsRemaining ?? 0}/${quota.jobRegenerationsLimit} left)`
                    : `Tailor resume (${quota.remaining ?? 0}/${quota.dailyLimit ?? 1} job left today)`
                  : 'Tailor resume for this job'}
        </Button>
        {quota?.upgradeRequired && (
          <Link href="/pricing" className="text-xs font-medium text-primary hover:underline">
            Use your normal resume or see plans
          </Link>
        )}
      </div>
      {tailor.isPending && <TailoringProgress resumeId={sourceId} jobId={jobId} />}
      {tailor.isError && <p className="text-xs text-red-600">{tailor.error instanceof Error ? tailor.error.message : 'Tailoring failed'}</p>}
      {last && (
        <div className="space-y-1 text-xs">
          <p className="font-medium text-green-700 dark:text-green-400">
            Saved &ldquo;{last.resume.fileName}&rdquo; and selected it for this application.
          </p>
          {last.ats && (
            <p>
              ATS estimate for this job: <span className="font-semibold">{last.ats.before}</span> → <span className="font-semibold text-green-700 dark:text-green-400">{last.ats.after}</span>
            </p>
          )}
          {last.cached && <p className="text-muted-foreground">Nothing changed since your last version, so it was reused and not counted.</p>}
          {(last.missingKeywords?.length ?? 0) > 0 && <MissingKeywords items={last.missingKeywords ?? []} />}
          {last.changes.length === 0 ? (
            <p className="text-muted-foreground">No safe improvements found; your original wording was kept.</p>
          ) : (
            last.changes.map((c) => (
              <details key={`${c.section}-${c.label}`} className="rounded bg-muted/40 p-2">
                <summary className="cursor-pointer">
                  {c.section}: {c.label}
                </summary>
                {c.reason && <p className="mt-1 text-muted-foreground">Why: {c.reason}</p>}
                <p className="mt-1 whitespace-pre-line text-muted-foreground">Before: {c.before || '(empty)'}</p>
                <p className="mt-1 whitespace-pre-line">After: {c.after}</p>
              </details>
            ))
          )}
          {last.rejected.length > 0 && (
            <p className="text-muted-foreground">Kept original for {last.rejected.length} item(s) where the AI added facts not in your resume.</p>
          )}
        </div>
      )}
      {selected && <ResumeSuggestionsPanel resumeId={selected} jobId={jobId} />}
    </div>
  );
}
