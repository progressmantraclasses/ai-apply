'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ACCOUNT_DELETION_GRACE_DAYS } from '@applypilot/config';
import { AuthScreen } from '@/components/auth-screen';
import { useAuth } from '@/components/providers';
import { SidebarShell } from '@/components/sidebar-shell';
import { Button, Card, Skeleton } from '@/components/ui';
import { apiFetch } from '@/lib/api';

export function AppGate({ children }: { children: React.ReactNode }) {
  const { user, isLoading, refreshUser, logout } = useAuth();
  const [recovering, setRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center p-8">
        <Card className="w-full max-w-md p-6 space-y-4">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </Card>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  if (user.scheduledDeletionAt) {
    const scheduledDate = new Date(user.scheduledDeletionAt);
    const msLeft = scheduledDate.getTime() - Date.now();
    const daysLeft = Math.max(0, Math.ceil(msLeft / 86_400_000));
    const formattedDate = Number.isNaN(scheduledDate.getTime())
      ? user.scheduledDeletionAt
      : scheduledDate.toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        });

    async function handleRecover() {
      setRecoverError(null);
      setRecovering(true);
      try {
        await apiFetch('/settings/account/recover', { method: 'POST' });
        await refreshUser();
      } catch (err) {
        setRecoverError(
          err instanceof Error ? err.message : 'Unable to recover account. Please try again.',
        );
      } finally {
        setRecovering(false);
      }
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
        <Card className="w-full max-w-lg space-y-5 p-7">
          <div className="space-y-2">
            <span className="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
              {ACCOUNT_DELETION_GRACE_DAYS}-Day Recovery Window
            </span>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
              Account Scheduled for Permanent Deletion
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Your account (<strong>{user.email}</strong>) is scheduled to be permanently deleted on{' '}
              <strong>{formattedDate}</strong> ({daysLeft} {daysLeft === 1 ? 'day' : 'days'} remaining).
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            Canceling deletion immediately restores full access to your profiles, uploaded and tailored resumes, applications, cover letters, outreach logs, saved jobs, and settings. If you do nothing, everything will be permanently erased after day {ACCOUNT_DELETION_GRACE_DAYS}.
          </div>

          {recoverError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {recoverError}
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <Button onClick={handleRecover} disabled={recovering}>
              {recovering ? 'Recovering account...' : 'Cancel Deletion & Recover Account'}
            </Button>
            <Button type="button" variant="outline" onClick={() => logout()} disabled={recovering}>
              Sign Out
            </Button>
          </div>

          <p className="text-center text-xs text-slate-500 dark:text-slate-400">
            Read our{' '}
            <Link href="/privacy" className="underline hover:text-slate-900 dark:hover:text-white">
              Privacy Policy
            </Link>{' '}
            and{' '}
            <Link href="/terms" className="underline hover:text-slate-900 dark:hover:text-white">
              Terms &amp; Conditions
            </Link>
            .
          </p>
        </Card>
      </div>
    );
  }

  return <SidebarShell>{children}</SidebarShell>;
}
