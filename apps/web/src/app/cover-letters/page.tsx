'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Loader2, RefreshCw, Save, Trash2 } from 'lucide-react';
import { AppGate } from '@/components/app-gate';
import { Badge, Button, Card, Input, Textarea } from '@/components/ui';
import { apiFetch, getStoredTokens } from '@/lib/api';

interface CoverLetter {
  id: string;
  companyName: string;
  jobTitle: string;
  variant: 'FULL' | 'SHORT';
  text: string;
  originalText: string;
  edited: boolean;
  version: number;
  createdAt: string;
  quality?: { attempts?: number; issues?: string[]; score?: number } | null;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
const ANGLES = [
  { value: 'balanced', label: 'Balanced' },
  { value: 'impact', label: 'Lead with a result' },
  { value: 'story', label: 'Open with a story' },
  { value: 'concise', label: 'Plain and brisk' },
] as const;

export default function CoverLettersPage() {
  return (
    <AppGate>
      <CoverLettersContent />
    </AppGate>
  );
}

function CoverLettersContent() {
  const queryClient = useQueryClient();
  const [companyName, setCompanyName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [recruiterName, setRecruiterName] = useState('');
  const [variant, setVariant] = useState<'FULL' | 'SHORT'>('FULL');
  const [angle, setAngle] = useState<(typeof ANGLES)[number]['value']>('balanced');
  const [note, setNote] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data: letters = [] } = useQuery({ queryKey: ['cover-letters'], queryFn: () => apiFetch<CoverLetter[]>('/cover-letters') });
  const active = letters.find((l) => l.id === activeId) ?? null;

  const generate = useMutation({
    mutationFn: () =>
      apiFetch<CoverLetter>('/cover-letters/generate', {
        method: 'POST',
        body: JSON.stringify({
          companyName,
          jobTitle,
          jobDescription: jobDescription || undefined,
          recruiterName: recruiterName || undefined,
          variant,
          angle,
          note: note || undefined,
        }),
      }),
    onSuccess: (letter) => {
      setError(null);
      // Show the letter from the reply itself instead of waiting for the list to load again.
      queryClient.setQueryData<CoverLetter[]>(['cover-letters'], (prev = []) => [letter, ...prev.filter((l) => l.id !== letter.id)]);
      setActiveId(letter.id);
      setDraft(letter.text);
      void queryClient.invalidateQueries({ queryKey: ['cover-letters'] });
    },
    onError: (e: Error) => setError(e.message),
  });

  const save = useMutation({
    mutationFn: () => apiFetch<CoverLetter>(`/cover-letters/${activeId}`, { method: 'PATCH', body: JSON.stringify({ text: draft }) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['cover-letters'] }),
    onError: (e: Error) => setError(e.message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiFetch(`/cover-letters/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActiveId(null);
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: ['cover-letters'] });
    },
  });

  const download = async (format: 'pdf' | 'docx') => {
    if (!activeId) return;
    const { accessToken } = getStoredTokens();
    const res = await fetch(`${API_BASE}/cover-letters/${activeId}/export?format=${format}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} });
    if (!res.ok) {
      setError('Could not export the letter.');
      return;
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `cover-letter.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const wordCount = draft.split(/\s+/).filter(Boolean).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <FileText className="h-6 w-6" /> Cover Letters
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Written for one job at one company, in your voice, using only your real experience. Set your voice on the Profile page.
        </p>
      </div>

      {error && <Card className="border-red-500/40 p-4 text-sm text-red-600">{error}</Card>}

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <div className="space-y-4">
          <Card className="space-y-3 p-5">
            <Input placeholder="Company" value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
            <Input placeholder="Job title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
            <Input placeholder="Hiring manager (optional)" value={recruiterName} onChange={(e) => setRecruiterName(e.target.value)} />
            <Textarea rows={7} placeholder="Paste the job description (the more specific, the better the letter)" value={jobDescription} onChange={(e) => setJobDescription(e.target.value)} />
            <Input placeholder="Anything to mention? (optional)" maxLength={400} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <select className="h-10 rounded-lg border border-border bg-background px-2 text-sm" value={variant} onChange={(e) => setVariant(e.target.value as 'FULL' | 'SHORT')}>
                <option value="FULL">Full letter</option>
                <option value="SHORT">Short note</option>
              </select>
              <select className="h-10 rounded-lg border border-border bg-background px-2 text-sm" value={angle} onChange={(e) => setAngle(e.target.value as typeof angle)}>
                {ANGLES.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
            <Button className="w-full" disabled={generate.isPending || !companyName.trim() || !jobTitle.trim()} onClick={() => generate.mutate()}>
              {generate.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {active ? 'Write a new version' : 'Write cover letter'}
            </Button>
          </Card>

          <Card className="p-5">
            <h2 className="mb-2 text-sm font-semibold">Saved letters</h2>
            {letters.length === 0 ? (
              <p className="text-sm text-muted-foreground">None yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {letters.map((l) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      className={`w-full py-2 text-left text-sm ${l.id === activeId ? 'font-semibold text-primary' : ''}`}
                      onClick={() => {
                        setActiveId(l.id);
                        setDraft(l.text);
                      }}
                    >
                      {l.jobTitle} · {l.companyName}
                      <span className="block text-xs text-muted-foreground">{new Date(l.createdAt).toLocaleDateString()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="space-y-3 p-5">
          {!active ? (
            <p className="py-16 text-center text-sm text-muted-foreground">Your letter will appear here. You can edit it before using it.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone={active.variant === 'FULL' ? 'blue' : 'neutral'}>{active.variant === 'FULL' ? 'Full letter' : 'Short note'}</Badge>
                  <span className="text-xs text-muted-foreground">{wordCount} words</span>
                  {active.quality?.score != null && <Badge tone="green">Quality {active.quality.score}/10</Badge>}
                  {active.edited && <Badge tone="amber">Edited</Badge>}
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => void download('pdf')}>
                    <Download className="h-3.5 w-3.5" /> PDF
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void download('docx')}>
                    <Download className="h-3.5 w-3.5" /> DOCX
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(draft)}>
                    Copy
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => window.confirm('Delete this letter?') && remove.mutate(active.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <Textarea rows={22} value={draft} onChange={(e) => setDraft(e.target.value)} className="leading-relaxed" />
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">Check every claim before you send. The letter only uses facts from your profile and resume.</p>
                <Button disabled={save.isPending || draft === active.text} onClick={() => save.mutate()}>
                  <Save className="h-4 w-4" /> Save edits
                </Button>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
