'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ResumeDto } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { Badge, Button, Card, Skeleton } from '@/components/ui';
import { apiFetch, getStoredTokens } from '@/lib/api';
import { downloadResumeFile, ResumeExportButtons, ResumeSuggestionsPanel } from '@/components/resume-assistant';

export default function ResumesPage() {
  return (
    <AppGate>
      <ResumesManager />
    </AppGate>
  );
}

function ResumesManager() {
  const queryClient = useQueryClient();
  const [selectedResume, setSelectedResume] = useState<ResumeDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: resumes = [], isLoading } = useQuery({
    queryKey: ['resumes'],
    queryFn: () => apiFetch<ResumeDto[]>('/resumes'),
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return apiFetch<ResumeDto>('/resumes/upload', {
        method: 'POST',
        body: formData,
      });
    },
    onSuccess: (created) => {
      setError(null);
      setSelectedResume(created);
      queryClient.setQueryData<ResumeDto[]>(['resumes'], (prev = []) => [created, ...prev.filter((r) => r.id !== created.id)]);
      void queryClient.invalidateQueries({ queryKey: ['resumes'] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Upload failed');
    },
  });

  const setDefaultMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<ResumeDto>(`/resumes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDefault: true }),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['resumes'] }),
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, fileName }: { id: string; fileName: string }) =>
      apiFetch<ResumeDto>(`/resumes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ fileName }),
      }),
    onSuccess: (updated) => {
      setSelectedResume(updated);
      void queryClient.invalidateQueries({ queryKey: ['resumes'] });
    },
  });

  const generateMutation = useMutation({
    mutationFn: (id: string) => apiFetch<ResumeDto>(`/resumes/${id}/generate`, { method: 'POST' }),
    onSuccess: (created) => {
      setError(null);
      setSelectedResume(created);
      queryClient.setQueryData<ResumeDto[]>(['resumes'], (prev = []) => [created, ...prev.filter((r) => r.id !== created.id)]);
      void queryClient.invalidateQueries({ queryKey: ['resumes'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Could not generate resume'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/resumes/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setSelectedResume(null);
      void queryClient.invalidateQueries({ queryKey: ['resumes'] });
    },
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      uploadMutation.mutate(file);
      e.target.value = '';
    }
  };

  const preview = selectedResume ?? resumes[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Resumes</h1>
          <p className="text-sm text-muted-foreground">
            Upload PDF or DOCX versions. Original files are preserved immutably and parsed into structured profile signals.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
          <span>{uploadMutation.isPending ? 'Uploading & Parsing...' : 'Upload PDF / DOCX'}</span>
          <input type="file" accept=".pdf,.docx" className="hidden" onChange={handleFileChange} />
        </label>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : resumes.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          No resumes uploaded yet. Upload your first PDF or DOCX resume above.
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-3">
            {resumes.map((resume) => (
              <Card
                key={resume.id}
                className={`p-4 cursor-pointer transition ${
                  preview?.id === resume.id ? 'border-primary ring-1 ring-primary' : ''
                }`}
                onClick={() => setSelectedResume(resume)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium text-sm">
                      {resume.fileName}
                      {resume.kind && resume.kind !== 'ORIGINAL' && (
                        <Badge tone="blue" className="ml-2">
                          {resume.kind === 'TAILORED' ? `Tailored v${resume.version ?? 1}` : 'Generated'}
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {resume.fileType.toUpperCase()} • {(resume.fileSize / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <Badge tone={resume.isDefault ? 'green' : 'neutral'}>
                    {resume.isDefault ? 'Default' : resume.parseStatus}
                  </Badge>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {!resume.isDefault && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDefaultMutation.mutate(resume.id);
                      }}
                    >
                      Set Default
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextName = window.prompt('Rename resume version:', resume.fileName);
                      if (nextName && nextName.trim() && nextName.trim() !== resume.fileName) {
                        renameMutation.mutate({ id: resume.id, fileName: nextName.trim() });
                      }
                    }}
                  >
                    Rename
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteMutation.mutate(resume.id);
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </Card>
            ))}
          </div>

          <Card className="lg:col-span-2 p-6 space-y-4">
            {preview ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold">{preview.fileName}</h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        const { accessToken } = getStoredTokens();
                        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
                        const res = await fetch(`${apiBase}/resumes/${preview.id}/file`, {
                          headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
                        });
                        if (!res.ok) return;
                        const blob = await res.blob();
                        const url = URL.createObjectURL(blob);
                        window.open(url, '_blank', 'noopener,noreferrer');
                        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
                      }}
                    >
                      Open Saved PDF
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void downloadResumeFile(preview.id, preview.fileName)}>
                      Download
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={generateMutation.isPending || !preview.parsedData}
                      onClick={() => generateMutation.mutate(preview.id)}
                    >
                      {generateMutation.isPending ? 'Generating...' : 'Generate clean PDF'}
                    </Button>
                    <Badge tone="blue">{preview.parseStatus}</Badge>
                  </div>
                </div>
                {preview.parsedData && <ResumeExportButtons key={`export-${preview.id}`} resumeId={preview.id} />}
                {preview.parsedData && <ResumeSuggestionsPanel key={preview.id} resumeId={preview.id} />}
                {preview.parsedData && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground">Extracted Skills</p>
                    <div className="flex flex-wrap gap-1.5">
                      {(preview.parsedData.skills ?? []).map((skill) => (
                        <Badge key={skill} tone="green">
                          {skill}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">Extracted Text Preview</p>
                  <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap">
                    {preview.parsedText || 'No text extracted yet.'}
                  </pre>
                </div>
              </>
            ) : null}
          </Card>
        </div>
      )}
    </div>
  );
}
