'use client';

import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Briefcase,
  Building2,
  CreditCard,
  DownloadCloud,
  ExternalLink,
  Globe,
  LayoutGrid,
  LogOut,
  Menu,
  RefreshCw,
  Shield,
  Store,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type { UserSummary } from '@applypilot/shared-types';
import { ActionButton, cn } from './ui';

export type AdminNavTab =
  | 'overview'
  | 'users'
  | 'user-analytics'
  | 'recruiters'
  | 'companies'
  | 'jobs'
  | 'sync'
  | 'career-pages'
  | 'payments'
  | 'payment-analytics'
  | 'activity';

interface AdminShellProps {
  adminUser: UserSummary;
  activeTab: AdminNavTab;
  onSelectTab: (tab: AdminNavTab) => void;
  title: string;
  subtitle?: string;
  onRefresh?: () => void;
  refreshing?: boolean;
  onLogout: () => void;
  userCount?: number;
  jobCount?: number;
  paymentCount?: number;
  children: React.ReactNode;
}

export function AdminShell({
  adminUser,
  activeTab,
  onSelectTab,
  title,
  subtitle,
  onRefresh,
  refreshing,
  onLogout,
  userCount,
  jobCount,
  paymentCount,
  children,
}: AdminShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const webAppUrl = process.env.NEXT_PUBLIC_WEB_URL || 'http://localhost:3000';

  const navItems: Array<{
    id: AdminNavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'users', label: 'Users', icon: Users, badge: userCount },
    { id: 'user-analytics', label: 'User Analytics', icon: BarChart3 },
    { id: 'recruiters', label: 'Recruiters & Apps', icon: Building2 },
    { id: 'companies', label: 'Companies', icon: Store },
    { id: 'jobs', label: 'Job Board', icon: Briefcase, badge: jobCount },
    { id: 'sync', label: 'ATS Sync', icon: DownloadCloud },
    { id: 'career-pages', label: 'Career Pages', icon: Globe },
    { id: 'payments', label: 'Payments & Plans', icon: CreditCard, badge: paymentCount },
    { id: 'payment-analytics', label: 'Payment Analytics', icon: TrendingUp },
    { id: 'activity', label: 'Activity Log', icon: Activity },
  ];

  return (
    <div className="flex min-h-screen bg-[#09090b] text-zinc-100">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col border-r border-zinc-800/80 bg-[#0c0c0e] transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-zinc-800/80 px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-zinc-100 text-zinc-950 font-bold text-xs tracking-tight">
              AJ
            </div>
            <div className="leading-none">
              <span className="text-sm font-semibold tracking-tight text-white">ApplyJobs</span>
              <span className="ml-1.5 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
                Admin
              </span>
            </div>
          </div>
          <button
            type="button"
            className="text-zinc-400 hover:text-white lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pt-4 pb-2">
          <p className="px-2.5 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Workspace
          </p>
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    setMobileOpen(false);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between rounded-md px-2.5 py-2 text-[13px] font-medium transition',
                    active
                      ? 'bg-zinc-800/90 text-white'
                      : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200',
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 text-zinc-400" />
                    {item.label}
                  </span>
                  {item.badge !== undefined ? (
                    <span className="text-[11px] tabular-nums text-zinc-500">{item.badge}</span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-auto border-t border-zinc-800/80 p-3 space-y-2">
          <a
            href={webAppUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            <span>Candidate Web App</span>
            <ExternalLink className="h-3.5 w-3.5 text-zinc-500" />
          </a>

          <div className="flex items-center justify-between gap-2 px-1 pt-1">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-zinc-200">
                {adminUser.displayName || 'Administrator'}
              </p>
              <p className="truncate text-[11px] text-zinc-500">{adminUser.email}</p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-zinc-800/80 bg-[#09090b]/90 px-6 backdrop-blur">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              className="text-zinc-400 hover:text-white lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open sidebar"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-white">{title}</h1>
              {subtitle ? <p className="truncate text-xs text-zinc-500">{subtitle}</p> : null}
            </div>
          </div>

          {onRefresh ? (
            <ActionButton variant="secondary" size="sm" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
              Refresh
            </ActionButton>
          ) : null}
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 p-6 space-y-6">{children}</main>
      </div>
    </div>
  );
}
