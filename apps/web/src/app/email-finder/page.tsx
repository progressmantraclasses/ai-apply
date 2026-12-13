'use client';

import React from 'react';
import { AppGate } from '@/components/app-gate';
import { EmailToolsPanel } from '@/components/email-tools-panel';

export default function EmailFinderPage() {
  return (
    <AppGate>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Email Validator &amp; Finder</h1>
          <p className="text-sm text-muted-foreground">
            Check whether any email address (Gmail or a custom domain) can receive mail, or enter a startup&apos;s domain to find
            its publicly listed, active email addresses.
          </p>
        </div>
        <EmailToolsPanel />
      </div>
    </AppGate>
  );
}
