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
interface TailorResponse {
  resume: ResumeDto;
  changes: Array<{ section: string; label: string; before: string; after: string }>;
  rejected: string[];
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

/** Resume audit + AI suggestions for one resume, optionally compared against one job's JD. */
export function ResumeSuggestionsPanel({ resumeId, jobId }: { resumeId: string; jobId?: string }) {
  const m = useMutation({
    mutationFn: () =>
      apiFetch<SuggestionsResponse>(`/resumes/${resumeId}/suggestions`, {
        method: 'POST',
        body: JSON.stringify(jobId ? { jobId } : {}),
      }),
  });
  const data = m.data;
  return (
    <div className="space-y-3">
      <Button size="sm" variant="outline" type="button" disabled={m.isPending} onClick={() => m.mutate()}>
        {m.isPending ? 'Analyzing...' : jobId ? 'Check resume vs this job' : 'Check resume & get suggestions'}
      </Button>
      {m.isError && <p className="text-xs text-red-600">{m.error instanceof Error ? m.error.message : 'Analysis failed'}</p>}
      {data && (
        <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
          <div className="flex items-center gap-2">
            <Badge tone={scoreTone(data.checklist.score)}>Resume score {data.checklist.score}/100</Badge>
            {!data.aiUsed && <span className="text-xs text-muted-foreground">AI suggestions unavailable (add an API key in Settings)</span>}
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
    queryKey: ['tailor-quota'],
    queryFn: () => apiFetch<TailorQuotaDto>('/resumes/tailor-quota'),
  });
  const selected = value || resumes.find((r) => r.isDefault)?.id || resumes[0]?.id || '';
  const [last, setLast] = useState<TailorResponse | null>(null);

  const tailor = useMutation({
    mutationFn: () => apiFetch<TailorResponse>(`/resumes/${selected}/tailor`, { method: 'POST', body: JSON.stringify({ jobId }) }),
    onSuccess: (res) => {
      setLast(res);
      onChange(res.resume.id);
      void queryClient.invalidateQueries({ queryKey: ['resumes'] });
      void queryClient.invalidateQueries({ queryKey: ['tailor-quota'] });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['tailor-quota'] });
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
            : quota?.upgradeRequired
              ? 'Daily limit reached (5/5)'
              : quota && !quota.isUnlimited
                ? `Tailor resume (${quota.remaining ?? 0}/5 left today)`
                : 'Tailor resume for this job'}
        </Button>
        {quota?.upgradeRequired && (
          <Link href="/pricing" className="text-xs font-medium text-primary hover:underline">
            Use normal resume or Upgrade to Pro →
          </Link>
        )}
      </div>
      {tailor.isError && <p className="text-xs text-red-600">{tailor.error instanceof Error ? tailor.error.message : 'Tailoring failed'}</p>}
      {last && (
        <div className="space-y-1 text-xs">
          <p className="font-medium text-green-700 dark:text-green-400">
            Saved &ldquo;{last.resume.fileName}&rdquo; and selected it for this application.
          </p>
          {last.changes.length === 0 ? (
            <p className="text-muted-foreground">No safe improvements found; your original wording was kept.</p>
          ) : (
            last.changes.map((c) => (
              <details key={`${c.section}-${c.label}`} className="rounded bg-muted/40 p-2">
                <summary className="cursor-pointer">
                  {c.section}: {c.label}
                </summary>
                <p className="mt-1 text-muted-foreground">Before: {c.before || '(empty)'}</p>
                <p className="mt-1">After: {c.after}</p>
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
