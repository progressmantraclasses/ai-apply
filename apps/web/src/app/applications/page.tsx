'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { APPLICATION_STATUS_ORDER } from '@applypilot/config';
import type { ApplicationDto, ApplicationStatus } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { Badge, Button, Card, Input, Skeleton } from '@/components/ui';
import { apiFetch } from '@/lib/api';

export default function ApplicationsPage() {
  return (
    <AppGate>
      <ApplicationsTracker />
    </AppGate>
  );
}

const BOARD_COLUMNS: Array<{ label: string; statuses: string[] }> = [
  { label: 'Saved', statuses: ['SAVED', 'SHORTLISTED'] },
  { label: 'Ready', statuses: ['READY_TO_APPLY', 'AWAITING_APPROVAL'] },
  { label: 'Applied', statuses: ['APPLIED'] },
  { label: 'Test / Interview', statuses: ['ASSESSMENT', 'INTERVIEW'] },
  { label: 'Outcome', statuses: ['OFFER', 'REJECTED', 'WITHDRAWN'] },
];

function ApplicationsTracker() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [view, setView] = useState<'list' | 'board'>('list');

  const { data, isLoading } = useQuery({
    queryKey: ['applications', statusFilter, search],
    queryFn: () => {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (search) params.set('q', search);
      return apiFetch<{ items: ApplicationDto[]; total: number }>(`/applications?${params.toString()}`);
    },
  });

  const { data: detail } = useQuery({
    queryKey: ['application', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () => apiFetch<ApplicationDto>(`/applications/${selectedId}`),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status, notes }: { id: string; status: ApplicationStatus; notes?: string }) =>
      apiFetch<ApplicationDto>(`/applications/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, notes, explicitUserApproval: true }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['applications'] });
      void queryClient.invalidateQueries({ queryKey: ['application', selectedId] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Applications</h1>
        <p className="text-sm text-muted-foreground">
          Centralized tracker across all stages, attached resume versions, answers, and audit history.
        </p>
      </div>

      <Card className="p-4 flex flex-wrap gap-3 items-center">
        <Input
          className="max-w-sm"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search company or job title..."
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
        >
          <option value="">All Statuses</option>
          {APPLICATION_STATUS_ORDER.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        <div className="flex gap-1" role="group" aria-label="View">
          <Button size="sm" variant={view === 'list' ? 'primary' : 'outline'} onClick={() => setView('list')} aria-pressed={view === 'list'}>
            List
          </Button>
          <Button size="sm" variant={view === 'board' ? 'primary' : 'outline'} onClick={() => setView('board')} aria-pressed={view === 'board'}>
            Board
          </Button>
        </div>
        <span className="text-xs text-muted-foreground ml-auto">{data?.total ?? 0} tracked</span>
      </Card>

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : !data?.items?.length ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          No applications tracked yet. Save jobs from Discover Jobs or use the ApplyJobs Chrome extension.
        </Card>
      ) : view === 'board' ? (
        <div className="overflow-x-auto pb-2">
          <div className="grid min-w-[1100px] grid-cols-5 gap-3">
            {BOARD_COLUMNS.map((col) => {
              const items = data.items.filter((a) => col.statuses.includes(a.status));
              return (
                <div key={col.label} className="rounded-xl bg-muted/40 p-2 space-y-2">
                  <p className="px-1 text-xs font-semibold">
                    {col.label} <span className="text-muted-foreground">({items.length})</span>
                  </p>
                  {items.map((app) => (
                    <Card key={app.id} className="p-3 space-y-2">
                      <p className="text-sm font-medium leading-snug">{app.job?.title}</p>
                      <p className="text-xs text-muted-foreground">{app.job?.companyName}</p>
                      <select
                        value={app.status}
                        aria-label={`Move ${app.job?.title ?? 'application'}`}
                        onChange={(e) => statusMutation.mutate({ id: app.id, status: e.target.value as ApplicationStatus })}
                        className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                      >
                        {APPLICATION_STATUS_ORDER.map((s) => (
                          <option key={s} value={s}>
                            {s.replace(/_/g, ' ')}
                          </option>
                        ))}
                      </select>
                    </Card>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-3">
            {data.items.map((app) => (
              <Card
                key={app.id}
                className={`p-4 cursor-pointer transition ${
                  selectedId === app.id ? 'border-primary ring-1 ring-primary' : ''
                }`}
                onClick={() => {
                  setSelectedId(app.id);
                  setNotesDraft(app.notes || '');
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-sm">{app.job?.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {app.job?.companyName} • {app.sourcePlatform}
                      {app.resume ? ` • Resume: ${app.resume.fileName}` : ''}
                    </p>
                  </div>
                  <select
                    value={app.status}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      statusMutation.mutate({
                        id: app.id,
                        status: e.target.value as ApplicationStatus,
                      })
                    }
                    className="h-8 rounded-lg border border-border bg-background px-2 text-xs"
                  >
                    {APPLICATION_STATUS_ORDER.map((s) => (
                      <option key={s} value={s}>
                        {s.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </div>
                {app.submittedAt && (
                  <p className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400">
                    Submitted: {new Date(app.submittedAt).toLocaleString()}
                  </p>
                )}
              </Card>
            ))}
          </div>

          <Card className="p-5 space-y-4">
            {detail ? (
              <>
                <div>
                  <Badge tone="blue">{detail.status.replace(/_/g, ' ')}</Badge>
                  <h2 className="mt-2 font-semibold">{detail.job?.title}</h2>
                  <p className="text-xs text-muted-foreground">{detail.job?.companyName}</p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Notes</label>
                  <Input
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Recruiter contact, next steps..."
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      statusMutation.mutate({
                        id: detail.id,
                        status: detail.status,
                        notes: notesDraft,
                      })
                    }
                  >
                    Save Notes
                  </Button>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">Status History</p>
                  <div className="space-y-2 max-h-60 overflow-auto">
                    {(detail.events ?? []).map((ev) => (
                      <div key={ev.id} className="rounded border border-border p-2 text-xs">
                        <p className="font-medium">{ev.eventType}</p>
                        <p className="text-muted-foreground">
                          {new Date(ev.createdAt).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Select an application to inspect notes, answers, and status history.
              </p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
