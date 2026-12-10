'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { adminFetch } from '@/lib/admin-api';
import { ActionButton, formatRelativeTime, Panel, StatusPill } from './ui';

interface CompanyRow {
  name: string;
  jobs: number;
  activeJobs: number;
  pendingJobs: number;
  recruiterJobsOwners: number;
  recruiterAccounts: number;
  applications: number;
  careerPages: number;
}

interface CompaniesPage {
  items: CompanyRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface CompanyDetail {
  name: string;
  jobCount: number;
  recruiters: Array<{ id: string; email: string; displayName: string | null; companyDomain: string | null; isActive: boolean; lastLoginAt: string | null }>;
  jobs: Array<{
    id: string;
    title: string;
    location: string | null;
    isBoardActive: boolean;
    approvalStatus: string;
    applicationMode: string;
    createdAt: string;
    _count: { applications: number };
  }>;
  careerPages: Array<{ id: string; url: string; platform: string; isActive: boolean; lastSyncedAt: string | null; totalSyncedCount: number }>;
}

export function AdminCompaniesPanel({
  refreshSignal,
  onOpenRecruiter,
}: {
  refreshSignal: number;
  onOpenRecruiter?: (recruiterId: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<CompaniesPage | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CompanyDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: '20' });
      if (query) qs.set('q', query);
      setData(await adminFetch<CompaniesPage>('/admin/companies?' + qs.toString()));
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to load companies.' });
    } finally {
      setLoading(false);
    }
  }, [page, query]);

  const loadDetail = useCallback(async (name: string) => {
    setLoading(true);
    try {
      setDetail(await adminFetch<CompanyDetail>('/admin/companies/detail?name=' + encodeURIComponent(name)));
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to load company.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList, refreshSignal]);

  useEffect(() => {
    if (selected) void loadDetail(selected);
    else setDetail(null);
  }, [selected, loadDetail, refreshSignal]);

  const act = async (path: string, name: string, active: boolean, okText: string) => {
    setNotice(null);
    try {
      await adminFetch(path, { method: 'POST', body: JSON.stringify({ companyName: name, active }) });
      setNotice({ tone: 'success', text: okText });
      await loadDetail(name);
      await loadList();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Action failed.' });
    }
  };

  const noticeEl = notice ? (
    <div
      className={
        notice.tone === 'success'
          ? 'rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300'
          : 'rounded-md border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300'
      }
    >
      {notice.text}
    </div>
  ) : null;

  /* ------------------------------------------------------- company page */
  if (selected && detail) {
    return (
      <div className="space-y-6">
        {noticeEl}
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <ActionButton variant="secondary" size="sm" onClick={() => setSelected(null)}>
            <ArrowLeft className="h-3.5 w-3.5" />
            All companies
          </ActionButton>
          <span>/</span>
          <span className="font-medium text-white">{detail.name}</span>
        </div>

        <Panel className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <h2 className="text-lg font-semibold text-white">{detail.name}</h2>
            <p className="text-xs text-zinc-400">
              {detail.jobCount} jobs · {detail.recruiters.length} recruiter accounts · {detail.careerPages.length} career pages
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => void act('/admin/companies/jobs-visibility', detail.name, false, 'All jobs of this company are hidden.')}
            >
              Hide all jobs
            </ActionButton>
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => void act('/admin/companies/jobs-visibility', detail.name, true, 'All jobs of this company are visible.')}
            >
              Show all jobs
            </ActionButton>
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => void act('/admin/companies/recruiters-status', detail.name, false, 'Recruiter accounts suspended and signed out.')}
            >
              Suspend recruiters
            </ActionButton>
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => void act('/admin/companies/recruiters-status', detail.name, true, 'Recruiter accounts reactivated.')}
            >
              Reactivate recruiters
            </ActionButton>
          </div>
        </Panel>

        <Panel className="overflow-hidden">
          <div className="border-b border-zinc-800/80 px-5 py-3.5 text-sm font-medium text-white">Recruiters</div>
          <div className="divide-y divide-zinc-800/60">
            {detail.recruiters.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                <div>
                  <div className="font-medium text-white">{r.displayName || r.email}</div>
                  <div className="font-mono text-[11px] text-zinc-400">{r.email}</div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill tone={r.isActive ? 'success' : 'danger'} dot>
                    {r.isActive ? 'Active' : 'Suspended'}
                  </StatusPill>
                  <span className="text-zinc-500">{r.lastLoginAt ? formatRelativeTime(r.lastLoginAt) : 'never signed in'}</span>
                  {onOpenRecruiter && (
                    <ActionButton variant="secondary" size="sm" onClick={() => onOpenRecruiter(r.id)}>
                      Manage →
                    </ActionButton>
                  )}
                </div>
              </div>
            ))}
            {detail.recruiters.length === 0 && <p className="px-5 py-6 text-center text-xs text-zinc-500">No recruiter accounts for this company.</p>}
          </div>
        </Panel>

        <Panel className="overflow-hidden">
          <div className="border-b border-zinc-800/80 px-5 py-3.5 text-sm font-medium text-white">Latest jobs (25)</div>
          <div className="divide-y divide-zinc-800/60">
            {detail.jobs.map((j) => (
              <div key={j.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                <div>
                  <div className="font-medium text-white">{j.title}</div>
                  <div className="text-[11px] text-zinc-400">
                    {j.location || 'Remote'} · {j.applicationMode.replace(/_/g, ' ')} · {j._count.applications} applicants
                  </div>
                </div>
                {j.approvalStatus === 'PENDING_APPROVAL' ? (
                  <StatusPill tone="warning" dot>Pending approval</StatusPill>
                ) : j.approvalStatus === 'REJECTED' ? (
                  <StatusPill tone="danger" dot>Rejected</StatusPill>
                ) : j.isBoardActive ? (
                  <StatusPill tone="success" dot>Live</StatusPill>
                ) : (
                  <StatusPill tone="warning">Hidden</StatusPill>
                )}
              </div>
            ))}
          </div>
        </Panel>

        {detail.careerPages.length > 0 && (
          <Panel className="overflow-hidden">
            <div className="border-b border-zinc-800/80 px-5 py-3.5 text-sm font-medium text-white">Career pages</div>
            <div className="divide-y divide-zinc-800/60">
              {detail.careerPages.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                  <span className="break-all text-zinc-300">{c.url}</span>
                  <span className="text-zinc-500">
                    {c.platform} · {c.totalSyncedCount} synced · {c.isActive ? 'active' : 'paused'}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </div>
    );
  }

  /* ------------------------------------------------------- directory */
  return (
    <div className="space-y-6">
      {noticeEl}
      <Panel className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-zinc-800/80 p-4 sm:flex-row sm:items-center sm:justify-between">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(queryInput.trim());
              setPage(1);
            }}
            className="flex max-w-md flex-1 gap-2"
          >
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Search company name…"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
              />
            </div>
            <ActionButton type="submit" variant="secondary" size="md">
              Search
            </ActionButton>
          </form>
          <span className="text-[11px] text-zinc-500">{data?.total ?? 0} companies · click one to manage it</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-800/80 bg-zinc-900/40 text-zinc-400">
              <tr>
                <th className="px-4 py-3 font-medium">Company</th>
                <th className="px-4 py-3 font-medium">Jobs (live / total)</th>
                <th className="px-4 py-3 font-medium">Pending approval</th>
                <th className="px-4 py-3 font-medium">Recruiters</th>
                <th className="px-4 py-3 font-medium">Applications</th>
                <th className="px-4 py-3 font-medium">Career pages</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60">
              {(data?.items ?? []).map((c) => (
                <tr key={c.name} onClick={() => setSelected(c.name)} className="cursor-pointer transition hover:bg-zinc-900/50">
                  <td className="px-4 py-3 font-medium text-white">{c.name}</td>
                  <td className="px-4 py-3 tabular-nums text-zinc-200">
                    {c.activeJobs} / {c.jobs}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {c.pendingJobs > 0 ? <StatusPill tone="warning">{c.pendingJobs}</StatusPill> : <span className="text-zinc-500">0</span>}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-zinc-300">{c.recruiterAccounts}</td>
                  <td className="px-4 py-3 tabular-nums text-emerald-400">{c.applications}</td>
                  <td className="px-4 py-3 tabular-nums text-zinc-300">{c.careerPages}</td>
                </tr>
              ))}
              {!loading && (!data || data.items.length === 0) && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-zinc-500">
                    No companies found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-800/80 px-4 py-3 text-xs text-zinc-400">
          <span>
            Page {data?.page ?? 1} of {data?.totalPages ?? 1}
          </span>
          <div className="flex items-center gap-2">
            <ActionButton variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </ActionButton>
            <ActionButton variant="secondary" size="sm" disabled={!data || page >= data.totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </ActionButton>
          </div>
        </div>
      </Panel>
    </div>
  );
}
