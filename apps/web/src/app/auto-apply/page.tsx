'use client';

import React from 'react';
import { AppGate } from '@/components/app-gate';
import { AutoApplyPanel } from '@/components/auto-apply-panel';

export default function AutoApplyPage() {
  return (
    <AppGate>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Browser Auto-Apply Queue</h1>
          <p className="text-sm text-muted-foreground">
            Queue jobs, pick a customized or default resume, and let ApplyPilot autofill every tab directly inside your Chrome browser.
          </p>
        </div>
        <AutoApplyPanel />
      </div>
    </AppGate>
  );
}
