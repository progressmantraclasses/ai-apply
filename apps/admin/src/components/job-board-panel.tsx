'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { safeHref } from '@/lib/safe-url';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  Eye,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { JobApplicationMode, JobApprovalStatus } from '@applypilot/shared-types';
import { adminFetch } from '@/lib/admin-api';
import {
  ActionButton,
  Panel,
  StatusPill,
  formatDateTime,
  formatInr,
} from './ui';

interface AdminJobRow {
  id: string;
  title: string;
  companyName: string;
  description: string;
  location: string | null;
  employmentType: string | null;
  workMode: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  atsPlatform: string | null;
  syncGroup?: string | null;
  approvalStatus?: JobApprovalStatus;
  approvalNotes?: string | null;
  applicationMode: JobApplicationMode;
  applicationUrl: string;
  isBoardActive: boolean;
  communityFillCount: number;
  postedAt?: string | null;
  expiresAt: string | null;
  createdAt: string;
  source?: { name: string; sourceType: string };
  recruiter?: { id: string; email: string; companyDomain: string | null; companyName: string | null } | null;
  _count?: { applications: number; automationSessions: number };
}

interface AdminJobsPageResponse {
  items: AdminJobRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  stats: {
    activeCount: number;
    expiredCount: number;
    recruiterCount: number;
    pendingApprovalCount?: number;
  };
  facets?: {
    syncGroups: Array<{ name: string; count: number }>;
  };
  queryTimeMs: number;
}

interface AdminJobDetailResponse extends AdminJobRow {
  applications: Array<{
    id: string;
    status: string;
    createdAt: string;
    user: { id: string; email: string };
    profile: { fullName: string; phone: string | null; location: string | null };
  }>;
  _count: { applications: number; automationSessions: number; jobMatches: number };
}

export function AdminJobBoardPanel({ refreshSignal }: { refreshSignal: number }) {
  const [data, setData] = useState<AdminJobsPageResponse | null>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(15);
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'ACTIVE' | 'PENDING_APPROVAL' | 'REJECTED' | 'EXPIRED' | 'PAUSED'
  >('ALL');
  const [feedFilter, setFeedFilter] = useState<'ALL' | 'RECRUITER' | 'EXTENSION' | 'ATS_SYNC'>('ALL');
  const [groupFilter, setGroupFilter] = useState('');
  const [atsFilter, setAtsFilter] = useState('');
  const [dateField, setDateField] = useState<'createdAt' | 'postedAt'>('createdAt');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedJobIds, setSelectedJobIds] = useState<Record<string, boolean>>({});
  const [bulkPreview, setBulkPreview] = useState<{
    matchedCount: number;
    sample: Array<{ id: string; title: string; companyName: string; syncGroup: string | null }>;
  } | null>(null);

  // View / Edit modals
  const [viewingJob, setViewingJob] = useState<AdminJobDetailResponse | null>(null);
  const [editingJob, setEditingJob] = useState<AdminJobRow | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editWorkMode, setEditWorkMode] = useState('');
  const [editType, setEditType] = useState('');
  const [editSalaryMin, setEditSalaryMin] = useState('');
  const [editSalaryMax, setEditSalaryMax] = useState('');
  const [editMode, setEditMode] = useState<JobApplicationMode>('EXTERNAL_PORTAL');
  const [editUrl, setEditUrl] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editExpires, setEditExpires] = useState('');
  const [editDesc, setEditDesc] = useState('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (q) qs.set('q', q);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (feedFilter !== 'ALL') qs.set('feed', feedFilter);
      if (groupFilter) qs.set('syncGroup', groupFilter);
      if (atsFilter) qs.set('atsPlatform', atsFilter);
      if (dateFrom) {
        qs.set('dateField', dateField);
        qs.set('dateFrom', dateFrom);
      }
      if (dateTo) {
        qs.set('dateField', dateField);
        qs.set('dateTo', dateTo);
      }

      const res = await adminFetch<AdminJobsPageResponse>(`/admin/jobs?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to load job board listings.',
      });
    } finally {
      setLoading(false);
    }
  }, [atsFilter, dateField, dateFrom, dateTo, feedFilter, groupFilter, limit, page, q, statusFilter]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs, refreshSignal]);

  const openView = async (id: string) => {
    try {
      const detail = await adminFetch<AdminJobDetailResponse>(`/admin/jobs/${id}`);
      setViewingJob(detail);
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Unable to load job details' });
    }
  };

  const openEdit = (job: AdminJobRow) => {
    setEditingJob(job);
    setEditTitle(job.title);
    setEditCompany(job.companyName);
    setEditLocation(job.location || '');
    setEditWorkMode(job.workMode || '');
    setEditType(job.employmentType || '');
    setEditSalaryMin(job.salaryMin ? String(job.salaryMin) : '');
    setEditSalaryMax(job.salaryMax ? String(job.salaryMax) : '');
    setEditMode(job.applicationMode);
    setEditUrl(job.applicationUrl);
    setEditActive(job.isBoardActive);
    setEditExpires(job.expiresAt ? job.expiresAt.slice(0, 10) : '');
    setEditDesc(job.description);
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingJob) return;
    setBusy(true);
    setNotice(null);
    try {
      await adminFetch(`/admin/jobs/${editingJob.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle.trim(),
          companyName: editCompany.trim(),
          location: editLocation.trim() || null,
          workMode: editWorkMode.trim() || null,
          employmentType: editType.trim() || null,
          salaryMin: editSalaryMin.trim() ? Number(editSalaryMin) : null,
          salaryMax: editSalaryMax.trim() ? Number(editSalaryMax) : null,
          applicationMode: editMode,
          applicationUrl: editUrl.trim(),
          isBoardActive: editActive,
          expiresAt: editExpires.trim() || null,
          description: editDesc.trim(),
        }),
      });
      setEditingJob(null);
      setNotice({ tone: 'success', text: 'Job updated cleanly.' });
      await loadJobs();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to update job' });
    } finally {
      setBusy(false);
    }
  };

  const handleApproval = async (
    job: AdminJobRow,
    approvalStatus: 'APPROVED' | 'REJECTED',
  ) => {
    const notes =
      approvalStatus === 'REJECTED'
        ? prompt(`Optional rejection reason for "${job.title}":`) ?? ''
        : undefined;
    setBusy(true);
    setNotice(null);
    try {
      await adminFetch(`/admin/jobs/${job.id}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({
          approvalStatus,
          ...(notes ? { approvalNotes: notes } : {}),
          activateBoard: approvalStatus === 'APPROVED',
        }),
      });
      setNotice({
        tone: 'success',
        text:
          approvalStatus === 'APPROVED'
            ? `Approved "${job.title}" — live on Candidate Job Board and unlocked for Recruiter.`
            : `Rejected "${job.title}" — hidden from candidates and locked for Recruiter.`,
      });
      if (viewingJob?.id === job.id) {
        setViewingJob(null);
      }
      await loadJobs();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Approval update failed' });
    } finally {
      setBusy(false);
    }
  };

  const buildBulkDeletePayload = (dryRun: boolean) => {
    const pickedIds = Object.keys(selectedJobIds).filter((id) => selectedJobIds[id]);
    return {
      ...(pickedIds.length > 0 ? { jobIds: pickedIds } : {}),
      ...(groupFilter ? { syncGroup: groupFilter } : {}),
      ...(atsFilter ? { atsPlatform: atsFilter } : {}),
      ...(feedFilter !== 'ALL' ? { feed: feedFilter } : {}),
      ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
      ...(dateFrom || dateTo ? { dateField } : {}),
      ...(dateFrom ? { dateFrom } : {}),
      ...(dateTo ? { dateTo } : {}),
      dryRun,
    };
  };

  const handlePreviewBulkDelete = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await adminFetch<{
        matchedCount: number;
        sample: Array<{ id: string; title: string; companyName: string; syncGroup: string | null }>;
      }>('/admin/jobs/bulk-delete', {
        method: 'POST',
        body: JSON.stringify(buildBulkDeletePayload(true)),
      });
      setBulkPreview(res);
    } catch (err) {
      setBulkPreview(null);
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Select at least one Group, Date Range, Feed, Status, or row checkbox first.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteBulkDelete = async () => {
    if (!bulkPreview || bulkPreview.matchedCount === 0) return;
    if (!confirm(`Permanently delete ${bulkPreview.matchedCount} matching job(s) from the Job Board?`)) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await adminFetch<{ deletedCount: number }>('/admin/jobs/bulk-delete', {
        method: 'POST',
        body: JSON.stringify(buildBulkDeletePayload(false)),
      });
      setBulkPreview(null);
      setSelectedJobIds({});
      setNotice({
        tone: 'success',
        text: `Deleted ${res.deletedCount} matching job(s) cleanly.`,
      });
      await loadJobs();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Bulk delete failed' });
    } finally {
      setBusy(false);
    }
  };

  const deleteJob = async (job: AdminJobRow) => {
    if (!confirm(`Delete "${job.title}" at ${job.companyName}?`)) return;
    setBusy(true);
    setNotice(null);
    try {
      await adminFetch(`/admin/jobs/${job.id}`, { method: 'DELETE' });
      setNotice({ tone: 'success', text: `Deleted "${job.title}".` });
      await loadJobs();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Delete failed' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={
            notice.tone === 'success'
              ? 'rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300'
              : 'rounded-md border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300'
          }
        >
          {notice.text}
        </div>
      )}

      {/* Board Metrics Bar */}
      <Panel className="grid divide-y divide-zinc-800/80 sm:grid-cols-5 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Total Jobs</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-white">{data?.total ?? 0}</p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Active on Board</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-400">
            {data?.stats?.activeCount ?? 0}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Pending Approval</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-amber-400">
            {data?.stats?.pendingApprovalCount ?? 0}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Expired Openings</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-zinc-300">
            {data?.stats?.expiredCount ?? 0}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Recruiter Posted</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-sky-300">
            {data?.stats?.recruiterCount ?? 0}
          </p>
        </div>
      </Panel>

      {(data?.stats?.pendingApprovalCount ?? 0) > 0 && statusFilter !== 'PENDING_APPROVAL' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span>
            <strong>{data?.stats?.pendingApprovalCount}</strong> recruiter job posting(s) are waiting for Admin approval before going live & unlocking applicant access.
          </span>
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => {
              setStatusFilter('PENDING_APPROVAL');
              setPage(1);
            }}
          >
            Review Pending Jobs →
          </ActionButton>
        </div>
      )}

      {/* Multi-Page Job Listings Table */}
      <Panel className="overflow-hidden">
        <div className="space-y-3 border-b border-zinc-800/80 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setQ(searchInput.trim());
                setPage(1);
              }}
              className="flex flex-1 gap-2 max-w-md"
            >
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search role, company, or location..."
                  className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
                />
              </div>
              <ActionButton type="submit" variant="secondary" size="md">
                Search
              </ActionButton>
            </form>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={feedFilter}
                onChange={(e) => {
                  setFeedFilter(e.target.value as typeof feedFilter);
                  setPage(1);
                }}
                className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
              >
                <option value="ALL">Feed: All Jobs</option>
                <option value="RECRUITER">Recruiter Posted</option>
                <option value="EXTENSION">Extension Fills</option>
                <option value="ATS_SYNC">ATS Synced</option>
              </select>

              <select
                value={groupFilter}
                onChange={(e) => {
                  setGroupFilter(e.target.value);
                  setBulkPreview(null);
                  setPage(1);
                }}
                className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
              >
                <option value="">Group: All</option>
                {(data?.facets?.syncGroups ?? []).map((g) => (
                  <option key={g.name} value={g.name}>
                    {g.name} ({g.count})
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as typeof statusFilter);
                  setBulkPreview(null);
                  setPage(1);
                }}
                className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
              >
                <option value="ALL">Status: All</option>
                <option value="ACTIVE">Active (Approved)</option>
                <option value="PENDING_APPROVAL">Pending Approval</option>
                <option value="REJECTED">Rejected</option>
                <option value="EXPIRED">Expired</option>
                <option value="PAUSED">Paused</option>
              </select>

              <select
                value={atsFilter}
                onChange={(e) => {
                  setAtsFilter(e.target.value);
                  setPage(1);
                }}
                className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
              >
                <option value="">ATS: All</option>
                <option value="RECRUITER_DIRECT">RECRUITER_DIRECT</option>
                <option value="GREENHOUSE">GREENHOUSE</option>
                <option value="LEVER">LEVER</option>
                <option value="ASHBY">ASHBY</option>
                <option value="WORKDAY">WORKDAY</option>
                <option value="LINKEDIN">LINKEDIN</option>
                <option value="INTERNSHALA">INTERNSHALA</option>
              </select>

              <select
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
                className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2 text-xs text-zinc-200"
              >
                <option value={15}>15 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
              </select>
            </div>
          </div>

          {/* Date Range Filter + Bulk Delete Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/60 p-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={dateField}
                onChange={(e) => {
                  setDateField(e.target.value as 'createdAt' | 'postedAt');
                  setBulkPreview(null);
                }}
                className="h-7 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-200"
              >
                <option value="createdAt">Synced Date</option>
                <option value="postedAt">Posted Date</option>
              </select>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setBulkPreview(null);
                  setPage(1);
                }}
                className="h-7 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-200"
              />
              <span className="text-zinc-500">to</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setBulkPreview(null);
                  setPage(1);
                }}
                className="h-7 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] text-zinc-200"
              />
              {(dateFrom || dateTo || groupFilter || statusFilter !== 'ALL' || feedFilter !== 'ALL' || atsFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setGroupFilter('');
                    setStatusFilter('ALL');
                    setFeedFilter('ALL');
                    setAtsFilter('');
                    setDateFrom('');
                    setDateTo('');
                    setSelectedJobIds({});
                    setBulkPreview(null);
                    setPage(1);
                  }}
                  className="text-[11px] text-zinc-400 hover:text-white underline"
                >
                  Reset filters
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <ActionButton
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void handlePreviewBulkDelete()}
              >
                <Trash2 className="h-3.5 w-3.5 text-red-400" />
                Bulk Delete by Group / Date
              </ActionButton>
            </div>
          </div>

          {bulkPreview && (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-red-200">
                  <strong>{bulkPreview.matchedCount}</strong> job(s) match your active filters / selection.
                </span>
                <div className="flex items-center gap-2">
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    onClick={() => setBulkPreview(null)}
                  >
                    Cancel
                  </ActionButton>
                  <ActionButton
                    variant="danger"
                    size="sm"
                    disabled={busy || bulkPreview.matchedCount === 0}
                    onClick={() => void handleExecuteBulkDelete()}
                  >
                    Confirm Delete ({bulkPreview.matchedCount})
                  </ActionButton>
                </div>
              </div>
              {bulkPreview.sample.length > 0 && (
                <div className="text-[11px] text-red-300/90 space-y-0.5">
                  Sample: {bulkPreview.sample.map((s) => `${s.title} (${s.companyName}${s.syncGroup ? ` · ${s.syncGroup}` : ''})`).join(', ')}
                </div>
              )}
            </div>
          )}

          {data ? (
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>
                Page {data.page} of {data.totalPages} · {data.total} matching jobs
              </span>
              <span className="tabular-nums">{data.queryTimeMs} ms</span>
            </div>
          ) : null}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800/80 bg-zinc-950/40 text-zinc-400">
                <th className="py-2.5 pl-4 pr-2 w-8">
                  <input
                    type="checkbox"
                    checked={
                      Boolean(data?.items?.length) &&
                      data!.items.every((j) => selectedJobIds[j.id])
                    }
                    onChange={(e) => {
                      const next: Record<string, boolean> = {};
                      if (e.target.checked && data?.items) {
                        data.items.forEach((j) => {
                          next[j.id] = true;
                        });
                      }
                      setSelectedJobIds(next);
                      setBulkPreview(null);
                    }}
                  />
                </th>
                <th className="py-2.5 pr-3 font-medium">Job / Company</th>
                <th className="py-2.5 pr-3 font-medium">Group / ATS</th>
                <th className="py-2.5 pr-3 font-medium">Stipend / Mode</th>
                <th className="py-2.5 pr-3 font-medium">Engagement</th>
                <th className="py-2.5 pr-3 font-medium">Approval / Deadline</th>
                <th className="py-2.5 pr-4 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {loading && !data ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-zinc-500">
                    Loading jobs...
                  </td>
                </tr>
              ) : !data?.items?.length ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-zinc-500">
                    No jobs match the current filters.
                  </td>
                </tr>
              ) : (
                data.items.map((job) => {
                  const expired = Boolean(job.expiresAt && new Date(job.expiresAt).getTime() <= Date.now());
                  const approval = job.approvalStatus ?? 'APPROVED';
                  return (
                    <tr key={job.id} className="transition hover:bg-zinc-800/30">
                      <td className="py-3 pl-4 pr-2">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedJobIds[job.id])}
                          onChange={(e) => {
                            setSelectedJobIds((prev) => ({ ...prev, [job.id]: e.target.checked }));
                            setBulkPreview(null);
                          }}
                        />
                      </td>
                      <td className="py-3 pr-3 max-w-xs">
                        <button
                          type="button"
                          onClick={() => void openView(job.id)}
                          className="text-left group"
                        >
                          <div className="truncate font-medium text-zinc-100 group-hover:underline">
                            {job.title}
                          </div>
                          <div className="truncate text-[11px] text-zinc-500">
                            {job.companyName} · {job.location || 'Remote'}
                            {job.recruiter ? ` · by ${job.recruiter.email}` : ''}
                          </div>
                        </button>
                      </td>
                      <td className="py-3 pr-3 space-y-1">
                        <div>
                          <StatusPill tone="info">
                            {job.atsPlatform || job.source?.sourceType || 'MANUAL'}
                          </StatusPill>
                        </div>
                        {job.syncGroup && (
                          <div className="text-[11px] text-zinc-400">{job.syncGroup}</div>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="tabular-nums text-zinc-200">
                          {job.salaryMin ? `₹${formatInr(job.salaryMin)}+/mo` : '—'}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {job.applicationMode === 'OUR_PLATFORM' ? 'Apply on Platform' : 'External Portal'}
                        </div>
                      </td>
                      <td className="py-3 pr-3 tabular-nums text-zinc-400">
                        {job._count?.applications ?? 0} apps · {job.communityFillCount} fills
                      </td>
                      <td className="py-3 pr-3 space-y-1">
                        {approval === 'PENDING_APPROVAL' ? (
                          <StatusPill tone="warning" dot>Pending Approval</StatusPill>
                        ) : approval === 'REJECTED' ? (
                          <StatusPill tone="danger" dot>Rejected</StatusPill>
                        ) : (
                          <StatusPill tone={expired ? 'danger' : job.isBoardActive ? 'success' : 'warning'} dot>
                            {expired ? 'Expired' : job.isBoardActive ? 'Live' : 'Paused'}
                          </StatusPill>
                        )}
                        <div className="text-[11px] tabular-nums text-zinc-500">
                          {new Date(job.postedAt || job.createdAt).toLocaleDateString('en-IN')}
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {approval !== 'APPROVED' && (
                            <ActionButton
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() => void handleApproval(job, 'APPROVED')}
                              title="Approve job on Job Board"
                            >
                              Approve
                            </ActionButton>
                          )}
                          {approval === 'PENDING_APPROVAL' && (
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() => void handleApproval(job, 'REJECTED')}
                              title="Reject job"
                            >
                              Reject
                            </ActionButton>
                          )}
                          <ActionButton variant="ghost" size="sm" onClick={() => void openView(job.id)} title="View">
                            <Eye className="h-3.5 w-3.5" />
                          </ActionButton>
                          <ActionButton variant="ghost" size="sm" onClick={() => openEdit(job)} title="Edit">
                            <Edit3 className="h-3.5 w-3.5" />
                          </ActionButton>
                          <ActionButton
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => void deleteJob(job)}
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-400" />
                          </ActionButton>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Multi-page Controls */}
        <div className="flex items-center justify-between border-t border-zinc-800/80 px-4 py-3 text-xs">
          <ActionButton
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Previous
          </ActionButton>
          <span className="tabular-nums text-zinc-500">
            Page {data?.page ?? page} of {data?.totalPages ?? 1}
          </span>
          <ActionButton
            variant="secondary"
            size="sm"
            disabled={!data || page >= data.totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" />
          </ActionButton>
        </div>
      </Panel>

      {/* VIEW DETAIL MODAL */}
      {viewingJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <Panel className="max-h-[88vh] w-full max-w-3xl overflow-y-auto bg-zinc-900 p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-zinc-800 pb-3">
              <div>
                <h3 className="text-base font-semibold text-white">{viewingJob.title}</h3>
                <p className="text-xs text-zinc-400">
                  {viewingJob.companyName} · {viewingJob.location || 'Remote'} ·{' '}
                  {viewingJob.atsPlatform || 'MANUAL'}
                </p>
              </div>
              <button onClick={() => setViewingJob(null)} className="text-zinc-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded border border-zinc-800 bg-zinc-950 p-3">
                <span className="text-zinc-500">Application Mode</span>
                <p className="mt-1 font-medium text-white">{viewingJob.applicationMode}</p>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950 p-3">
                <span className="text-zinc-500">Stipend / Salary</span>
                <p className="mt-1 font-medium text-white">
                  {viewingJob.salaryMin ? `₹${formatInr(viewingJob.salaryMin)}+` : 'Unspecified'}
                </p>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950 p-3">
                <span className="text-zinc-500">Expires</span>
                <p className="mt-1 font-medium text-white">{formatDateTime(viewingJob.expiresAt)}</p>
              </div>
            </div>

            <div className="rounded border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-300 whitespace-pre-wrap max-h-48 overflow-y-auto">
              {viewingJob.description}
            </div>

            <div className="flex items-center justify-between text-xs">
              <a
                href={safeHref(viewingJob.applicationUrl) ?? '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sky-400 hover:underline"
              >
                Open Application URL <ExternalLink className="h-3 w-3" />
              </a>
              <span className="text-zinc-500">
                {viewingJob._count.applications} applicants · {viewingJob._count.automationSessions} extension fills
              </span>
            </div>

            {viewingJob.applications.length > 0 && (
              <div className="space-y-2 border-t border-zinc-800 pt-3 text-xs">
                <p className="font-medium text-white">Recent Applicants ({viewingJob.applications.length})</p>
                <div className="divide-y divide-zinc-800/70">
                  {viewingJob.applications.map((a) => (
                    <div key={a.id} className="flex items-center justify-between py-2">
                      <span>
                        {a.profile.fullName} ({a.user.email})
                      </span>
                      <StatusPill tone="neutral">{a.status}</StatusPill>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* EDIT JOB MODAL */}
      {editingJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <Panel className="max-h-[90vh] w-full max-w-2xl overflow-y-auto bg-zinc-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Edit Job Posting</h3>
              <button onClick={() => setEditingJob(null)} className="text-zinc-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={saveEdit} className="space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-zinc-400">Title</label>
                  <input
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Company</label>
                  <input
                    required
                    value={editCompany}
                    onChange={(e) => setEditCompany(e.target.value)}
                    className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Location</label>
                  <input
                    value={editLocation}
                    onChange={(e) => setEditLocation(e.target.value)}
                    className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-zinc-400">Work Mode</label>
                    <input
                      value={editWorkMode}
                      onChange={(e) => setEditWorkMode(e.target.value)}
                      className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-zinc-400">Type</label>
                    <input
                      value={editType}
                      onChange={(e) => setEditType(e.target.value)}
                      className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Min Stipend/Salary</label>
                  <input
                    type="number"
                    value={editSalaryMin}
                    onChange={(e) => setEditSalaryMin(e.target.value)}
                    className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Max Stipend/Salary</label>
                  <input
                    type="number"
                    value={editSalaryMax}
                    onChange={(e) => setEditSalaryMax(e.target.value)}
                    className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Application Mode</label>
                  <select
                    value={editMode}
                    onChange={(e) => setEditMode(e.target.value as JobApplicationMode)}
                    className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                  >
                    <option value="EXTERNAL_PORTAL">External Portal</option>
                    <option value="OUR_PLATFORM">Our Platform</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Deadline Date</label>
                  <input
                    type="date"
                    value={editExpires}
                    onChange={(e) => setEditExpires(e.target.value)}
                    className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-zinc-400">Application URL</label>
                <input
                  type="url"
                  required
                  value={editUrl}
                  onChange={(e) => setEditUrl(e.target.value)}
                  className="h-9 w-full rounded border border-zinc-700 bg-zinc-950 px-3 text-white"
                />
              </div>

              <label className="flex items-center gap-2 text-zinc-300">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                />
                Active on Live Job Board
              </label>

              <div>
                <label className="mb-1 block text-zinc-400">Description</label>
                <textarea
                  rows={4}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full rounded border border-zinc-700 bg-zinc-950 p-3 text-white"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <ActionButton type="button" variant="secondary" className="flex-1" onClick={() => setEditingJob(null)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" className="flex-1" disabled={busy}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {busy ? 'Saving...' : 'Save Changes'}
                </ActionButton>
              </div>
            </form>
          </Panel>
        </div>
      )}
    </div>
  );
}
