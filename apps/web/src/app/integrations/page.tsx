'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ATSSupportedPlatform } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { Badge, Card, Skeleton } from '@/components/ui';
import { apiFetch } from '@/lib/api';

export default function IntegrationsPage() {
  return (
    <AppGate>
      <IntegrationsContent />
    </AppGate>
  );
}

function IntegrationsContent() {
  const { data: platforms = [], isLoading } = useQuery({
    queryKey: ['ats-supported'],
    queryFn: () => apiFetch<ATSSupportedPlatform[]>('/ats/supported'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
        <p className="text-sm text-muted-foreground">
          Supported ATS adapters, public job feed sync capabilities, and Chrome extension instructions.
        </p>
      </div>

      {isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {platforms.map((p) => (
            <Card key={p.platform} className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-base">{p.name}</h2>
                <Badge tone={p.supportsAutofill ? 'green' : 'neutral'}>
                  {p.supportsAutofill ? 'Extension Autofill' : 'Assisted'}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">{p.notes}</p>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge tone={p.supportsPublicJobSync ? 'blue' : 'neutral'}>
                  Public Feed Sync: {p.supportsPublicJobSync ? 'Yes' : 'No'}
                </Badge>
                <Badge tone={p.supportsRestrictedAutoSubmit ? 'amber' : 'neutral'}>
                  Restricted Auto-Submit: {p.supportsRestrictedAutoSubmit ? 'Guarded' : 'Manual Only'}
                </Badge>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Card className="p-5 space-y-2">
        <h2 className="font-semibold">Chrome Extension (Manifest V3)</h2>
        <p className="text-sm text-muted-foreground">
          Build <code className="rounded bg-muted px-1">apps/extension</code> with{' '}
          <code className="rounded bg-muted px-1">npm run build --workspace=@applypilot/extension</code> and load{' '}
          <code className="rounded bg-muted px-1">apps/extension/dist</code> via{' '}
          <code className="rounded bg-muted px-1">chrome://extensions</code> (Developer Mode → Load unpacked).
        </p>
      </Card>
    </div>
  );
}
