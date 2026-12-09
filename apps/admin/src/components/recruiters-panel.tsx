'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  FileText,
  Search,
  Users,
  X,
} from 'lucide-react';
import { adminFetch } from '@/lib/admin-api';
import {
  ActionButton,
  Panel,
  StatusPill,
  cn,
  formatDateTime,
  formatInr,
  formatRelativeTime,
} from './ui';

interface RecruiterRow {
  id: string;
  email: string;
  displayName: string | null;
  companyName: string | null;
  companyDomain: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  jobsCount: number;
  activeJobsCount: number;
  applicantsCount: number;
}

interface RecruitersPageResponse {
  items: RecruiterRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  stats: {
    totalRecruiters: number;
    totalRecruiterJobs: number;
    totalRecruiterApplications: number;
  };
  queryTimeMs: number;
}

interface RecruiterDetailResponse {
  recruiter: {
    id: string;
    email: string;
    displayName: string | null;
    companyName: string | null;
    companyDomain: string | null;
    isActive: boolean;
    createdAt: string;
    recruiterJobs: Array<{
      id: string;
      title: string;
      companyName: string;
      salaryMin: number | null;
      salaryMax: number | null;
      applicationMode: string;
      isBoardActive: boolean;
      createdAt: string;
      _count: { applications: number };
    }>;
  };
  recentApplications: Array<{
    id: string;
    status: string;
    createdAt: string;
    job: { id: string; title: string; companyName: string };
    profile: { fullName: string; email: string | null; phone: string | null; location: string | null };
    resume: { id: string; fileName: string } | null;
  }>;
}

interface RecruiterApplicationRow {
  id: string;
  status: string;
  createdAt: string;
  submittedAt: string | null;
  user: { id: string; email: string; displayName: string | null };
  profile: {
    fullName: string;
    email: string | null;
    phone: string | null;
    location: string | null;
    currentDesignation: string | null;
    experienceYears: number | null;
    linkedinUrl: string | null;
    profileSkills: Array<{ skill: { name: string } }>;
  };
  resume: { id: string; fileName: string; fileType: string } | null;
  answers?: Array<{ id: string; question: string; questionType: string; answer: string }>;
  job: {
    id: string;
    title: string;
    companyName: string;
    location: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
    applicationMode: string;
    recruiter: { id: string; email: string; companyName: string | null; companyDomain: string | null } | null;
  };
}

interface RecruiterAppsPageResponse {
  items: RecruiterApplicationRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  queryTimeMs: number;
}

const APP_STATUSES = [
  'APPLIED',
  'SHORTLISTED',
  'ASSESSMENT',
  'INTERVIEW',
  'OFFER',
  'REJECTED',
];

export function AdminRecruitersPanel({ refreshSignal }: { refreshSignal: number }) {
  const [subTab, setSubTab] = useState<'recruiters' | 'applications'>('applications');
  const [recPageData, setRecPageData] = useState<RecruitersPageResponse | null>(null);
  const [recPage, setRecPage] = useState(1);
  const [recQueryInput, setRecQueryInput] = useState('');
  const [recQuery, setRecQuery] = useState('');
  const [selectedRecruiter, setSelectedRecruiter] = useState<RecruiterDetailResponse | null>(null);

  const [appsData, setAppsData] = useState<RecruiterAppsPageResponse | null>(null);
  const [appsPage, setAppsPage] = useState(1);
  const [appsQueryInput, setAppsQueryInput] = useState('');
  const [appsQuery, setAppsQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [recruiterFilter, setRecruiterFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const recQs = new URLSearchParams({ page: String(recPage), limit: '15' });
      if (recQuery) recQs.set('q', recQuery);

      const appQs = new URLSearchParams({ page: String(appsPage), limit: '20' });
      if (appsQuery) appQs.set('q', appsQuery);
      if (statusFilter !== 'ALL') appQs.set('status', statusFilter);
      if (recruiterFilter) appQs.set('recruiterId', recruiterFilter);

      const [rRes, aRes] = await Promise.all([
        adminFetch<RecruitersPageResponse>(`/admin/recruiters?${recQs.toString()}`),
        adminFetch<RecruiterAppsPageResponse>(`/admin/recruiter-applications?${appQs.toString()}`),
      ]);
      setRecPageData(rRes);
      setAppsData(aRes);
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to load recruiter data.',
      });
    } finally {
      setLoading(false);
    }
  }, [appsPage, appsQuery, recPage, recQuery, recruiterFilter, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshSignal]);

  const inspectRecruiter = async (id: string) => {
    try {
      const detail = await adminFetch<RecruiterDetailResponse>(`/admin/recruiters/${id}`);
      setSelectedRecruiter(detail);
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to load recruiter profile.',
      });
    }
  };

  const updateAppStatus = async (applicationId: string, status: string) => {
    setNotice(null);
    try {
      await adminFetch(`/admin/recruiter-applications/${applicationId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice({ tone: 'success', text: `Application marked as ${status}.` });
      await loadData();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update status.',
      });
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

      {/* Summary Strip */}
      <Panel className="grid divide-y divide-zinc-800/80 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Registered Recruiters</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-white">
            {recPageData?.stats.totalRecruiters ?? 0}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Recruiter Job Postings</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-sky-300">
            {recPageData?.stats.totalRecruiterJobs ?? 0}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Total Candidate Applications</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-400">
            {recPageData?.stats.totalRecruiterApplications ?? 0}
          </p>
        </div>
      </Panel>

      {/* Sub-navigation toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900/70 p-1 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('applications')}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition',
              subTab === 'applications'
                ? 'bg-zinc-100 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200',
            )}
          >
            <Users className="h-3.5 w-3.5" />
            Recruiter Applications ({appsData?.total ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('recruiters')}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition',
              subTab === 'recruiters'
                ? 'bg-zinc-100 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200',
            )}
          >
            <Building2 className="h-3.5 w-3.5" />
            Recruiters & Companies ({recPageData?.total ?? 0})
          </button>
        </div>

        {recruiterFilter && subTab === 'applications' && (
          <ActionButton
            variant="ghost"
            size="sm"
            onClick={() => {
              setRecruiterFilter('');
              setAppsPage(1);
            }}
          >
            <X className="h-3.5 w-3.5" />
            Clear Recruiter Filter
          </ActionButton>
        )}
      </div>

      {/* Sub-tab 1: All Applications to Recruiters */}
      {subTab === 'applications' ? (
        <Panel className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-zinc-800/80 p-4 lg:flex-row lg:items-center lg:justify-between">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppsQuery(appsQueryInput.trim());
                setAppsPage(1);
              }}
              className="flex flex-1 gap-2 max-w-md"
            >
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  value={appsQueryInput}
                  onChange={(e) => setAppsQueryInput(e.target.value)}
                  placeholder="Search candidate, email, job, company, or recruiter..."
                  className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
                />
              </div>
              <ActionButton type="submit" variant="secondary" size="md">
                Search
              </ActionButton>
            </form>

            <div className="flex items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setAppsPage(1);
                }}
                className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-300"
              >
                <option value="ALL">Status: All</option>
                {APP_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800/80 bg-zinc-900/40 text-zinc-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Candidate</th>
                  <th className="px-4 py-3 font-medium">Applied Role & Company</th>
                  <th className="px-4 py-3 font-medium">Recruiter Email</th>
                  <th className="px-4 py-3 font-medium">Resume & Profile</th>
                  <th className="px-4 py-3 font-medium">Applied</th>
                  <th className="px-4 py-3 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {(appsData?.items ?? []).map((app) => (
                  <tr key={app.id} className="hover:bg-zinc-900/40">
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{app.profile.fullName}</div>
                      <div className="text-[11px] text-zinc-400">
                        {app.profile.email || app.user.email}
                        {app.profile.phone ? ` · ${app.profile.phone}` : ''}
                      </div>
                      {app.profile.profileSkills?.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {app.profile.profileSkills.slice(0, 4).map((ps) => (
                            <span
                              key={ps.skill.name}
                              className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300"
                            >
                              {ps.skill.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-zinc-200">{app.job.title}</div>
                      <div className="text-[11px] text-zinc-400">
                        {app.job.companyName}
                        {app.job.salaryMin ? ` · ₹${formatInr(app.job.salaryMin)}/mo` : ''}
                      </div>
                      {app.answers && app.answers.length > 0 && (
                        <div className="mt-1 space-y-0.5 border-l border-zinc-700 pl-2 text-[10px] text-zinc-400">
                          {app.answers.slice(0, 3).map((a) => (
                            <div key={a.id} className="truncate max-w-[260px]">
                              <span className="text-zinc-300">{a.question}:</span> {a.answer}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-[11px] text-zinc-300">
                        {app.job.recruiter?.email || '—'}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        @{app.job.recruiter?.companyDomain || 'company'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {app.resume ? (
                        <div className="flex items-center gap-1 text-zinc-300">
                          <FileText className="h-3.5 w-3.5 text-zinc-500" />
                          <span className="max-w-[140px] truncate">{app.resume.fileName}</span>
                        </div>
                      ) : (
                        <span className="text-zinc-500">No resume attached</span>
                      )}
                      {app.profile.linkedinUrl && (
                        <a
                          href={app.profile.linkedinUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                        >
                          LinkedIn <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </td>
                    <td className="px-4 py-3 text-zinc-400 tabular-nums">
                      {formatRelativeTime(app.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <select
                        value={app.status}
                        onChange={(e) => void updateAppStatus(app.id, e.target.value)}
                        className="h-7 rounded border border-zinc-800 bg-zinc-950 px-2 text-[11px] text-zinc-200"
                      >
                        {APP_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
                {!loading && (!appsData || appsData.items.length === 0) && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-zinc-500">
                      No recruiter applications match the current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-zinc-800/80 px-4 py-3 text-xs text-zinc-400">
            <span>
              Page {appsData?.page ?? 1} of {appsData?.totalPages ?? 1} · {appsData?.total ?? 0} total
            </span>
            <div className="flex items-center gap-2">
              <ActionButton
                variant="secondary"
                size="sm"
                disabled={appsPage <= 1}
                onClick={() => setAppsPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </ActionButton>
              <ActionButton
                variant="secondary"
                size="sm"
                disabled={!appsData || appsPage >= appsData.totalPages}
                onClick={() => setAppsPage((p) => p + 1)}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </ActionButton>
            </div>
          </div>
        </Panel>
      ) : (
        /* Sub-tab 2: Recruiters & Companies */
        <Panel className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-zinc-800/80 p-4 sm:flex-row sm:items-center sm:justify-between">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setRecQuery(recQueryInput.trim());
                setRecPage(1);
              }}
              className="flex flex-1 gap-2 max-w-md"
            >
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  value={recQueryInput}
                  onChange={(e) => setRecQueryInput(e.target.value)}
                  placeholder="Search recruiter email, name, company, or @domain..."
                  className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
                />
              </div>
              <ActionButton type="submit" variant="secondary" size="md">
                Search
              </ActionButton>
            </form>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800/80 bg-zinc-900/40 text-zinc-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Recruiter & Company</th>
                  <th className="px-4 py-3 font-medium">Work Domain</th>
                  <th className="px-4 py-3 font-medium">Posted Jobs</th>
                  <th className="px-4 py-3 font-medium">Applicants</th>
                  <th className="px-4 py-3 font-medium">Last Active</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {(recPageData?.items ?? []).map((r) => (
                  <tr key={r.id} className="hover:bg-zinc-900/40">
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{r.companyName || r.companyDomain}</div>
                      <div className="font-mono text-[11px] text-zinc-400">{r.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill tone="info">@{r.companyDomain || 'company'}</StatusPill>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-zinc-200">
                      {r.activeJobsCount} active / {r.jobsCount} total
                    </td>
                    <td className="px-4 py-3 tabular-nums text-emerald-400 font-medium">
                      {r.applicantsCount}
                    </td>
                    <td className="px-4 py-3 text-zinc-400">
                      {r.lastLoginAt ? formatRelativeTime(r.lastLoginAt) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          onClick={() => void inspectRecruiter(r.id)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Inspect
                        </ActionButton>
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setRecruiterFilter(r.id);
                            setAppsPage(1);
                            setSubTab('applications');
                          }}
                        >
                          Applications ({r.applicantsCount})
                        </ActionButton>
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && (!recPageData || recPageData.items.length === 0) && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-zinc-500">
                      No recruiter accounts registered yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-zinc-800/80 px-4 py-3 text-xs text-zinc-400">
            <span>
              Page {recPageData?.page ?? 1} of {recPageData?.totalPages ?? 1} · {recPageData?.total ?? 0} total
            </span>
            <div className="flex items-center gap-2">
              <ActionButton
                variant="secondary"
                size="sm"
                disabled={recPage <= 1}
                onClick={() => setRecPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </ActionButton>
              <ActionButton
                variant="secondary"
                size="sm"
                disabled={!recPageData || recPage >= recPageData.totalPages}
                onClick={() => setRecPage((p) => p + 1)}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </ActionButton>
            </div>
          </div>
        </Panel>
      )}

      {/* Recruiter Detail Modal */}
      {selectedRecruiter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <Panel className="max-h-[90vh] w-full max-w-3xl overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  {selectedRecruiter.recruiter.companyName || selectedRecruiter.recruiter.companyDomain}
                </h2>
                <p className="text-xs text-zinc-400">
                  {selectedRecruiter.recruiter.email} · @{selectedRecruiter.recruiter.companyDomain} · Joined{' '}
                  {formatDateTime(selectedRecruiter.recruiter.createdAt)}
                </p>
              </div>
              <ActionButton variant="ghost" size="sm" onClick={() => setSelectedRecruiter(null)}>
                <X className="h-4 w-4" />
              </ActionButton>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                Posted Jobs ({selectedRecruiter.recruiter.recruiterJobs.length})
              </h3>
              {selectedRecruiter.recruiter.recruiterJobs.map((job) => (
                <div
                  key={job.id}
                  className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-medium text-white">{job.title}</div>
                    <div className="text-zinc-400">
                      ₹{formatInr(job.salaryMin ?? 0)}/mo · {job.applicationMode}
                    </div>
                  </div>
                  <StatusPill tone={job.isBoardActive ? 'success' : 'neutral'}>
                    {job._count.applications} applicants
                  </StatusPill>
                </div>
              ))}
              {selectedRecruiter.recruiter.recruiterJobs.length === 0 && (
                <p className="text-xs text-zinc-500">No jobs posted by this recruiter yet.</p>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                Recent Applications Received ({selectedRecruiter.recentApplications.length})
              </h3>
              {selectedRecruiter.recentApplications.map((app) => (
                <div
                  key={app.id}
                  className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-medium text-white">
                      {app.profile.fullName}{' '}
                      <span className="text-zinc-400">→ {app.job.title}</span>
                    </div>
                    <div className="text-zinc-500">
                      {app.profile.email} {app.resume ? `· ${app.resume.fileName}` : ''}
                    </div>
                  </div>
                  <StatusPill tone="info">{app.status}</StatusPill>
                </div>
              ))}
              {selectedRecruiter.recentApplications.length === 0 && (
                <p className="text-xs text-zinc-500">No applications yet.</p>
              )}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
