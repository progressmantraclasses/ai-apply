'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { safeHref } from '@/lib/safe-url';
import {
  ArrowLeft,
  Briefcase,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  FileText,
  Search,
  UserCheck,
  Users,
} from 'lucide-react';
import type { CustomQuestionField, JobApprovalStatus } from '@applypilot/shared-types';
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

interface RecruiterJobSummary {
  id: string;
  title: string;
  companyName: string;
  description: string;
  location: string | null;
  workMode: string | null;
  employmentType: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  applicationMode: string;
  applicationUrl: string;
  isBoardActive: boolean;
  approvalStatus?: JobApprovalStatus;
  expiresAt: string | null;
  createdAt: string;
  customQuestions?: CustomQuestionField[] | null;
  _count: { applications: number; automationSessions: number };
}

interface RecruiterDetailResponse {
  recruiter: {
    id: string;
    email: string;
    displayName: string | null;
    companyName: string | null;
    companyDomain: string | null;
    isActive: boolean;
    lastLoginAt: string | null;
    createdAt: string;
    recruiterJobs: RecruiterJobSummary[];
  };
  applicationStats: Array<{ status: string; count: number }>;
  // Summary only: contact details and answers are opened one application at a time (and logged).
  recentApplications: Array<{
    id: string;
    status: string;
    createdAt: string;
    profile: { fullName: string };
    job: { id: string; title: string; companyName: string };
  }>;
}

interface AdminJobDetailResponse {
  id: string;
  title: string;
  companyName: string;
  description: string;
  location: string | null;
  workMode: string | null;
  employmentType: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  applicationMode: string;
  applicationUrl: string;
  isBoardActive: boolean;
  approvalStatus?: JobApprovalStatus;
  approvalNotes?: string | null;
  expiresAt: string | null;
  createdAt: string;
  customQuestions?: CustomQuestionField[] | null;
  recruiter: { id: string; email: string; companyDomain: string | null; companyName: string | null } | null;
  applications: Array<{
    id: string;
    status: string;
    createdAt: string;
    user: { id: string; email: string };
    profile: {
      fullName: string;
      email: string | null;
      phone: string | null;
      location: string | null;
      linkedinUrl: string | null;
      githubUrl: string | null;
      portfolioUrl: string | null;
      currentDesignation: string | null;
      experienceYears: number | null;
      profileSkills: Array<{ skill: { name: string } }>;
    };
    resume: { id: string; fileName: string; fileType: string } | null;
    answers?: Array<{ id: string; question: string; questionType: string; answer: string }>;
  }>;
  _count: { applications: number; automationSessions: number; jobMatches: number };
}

interface RecruiterApplicationRow {
  id: string;
  status: string;
  createdAt: string;
  submittedAt: string | null;
  profile: { fullName: string; currentDesignation: string | null };
  job: {
    id: string;
    title: string;
    companyName: string;
    recruiter: { id: string; companyName: string | null } | null;
  };
}

interface RecruiterAppsPageResponse {
  items: RecruiterApplicationRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  requiresScope?: boolean;
  message?: string;
  queryTimeMs: number;
}

interface ApplicationDetail {
  id: string;
  status: string;
  createdAt: string;
  profile: {
    fullName: string;
    email: string | null;
    phone: string | null;
    location: string | null;
    currentDesignation: string | null;
    experienceYears: number | null;
    linkedinUrl: string | null;
    githubUrl: string | null;
    portfolioUrl: string | null;
  };
  resume: { id: string; fileName: string; fileType: string } | null;
  answers: Array<{ id: string; question: string; questionType: string; answer: string }>;
  job: { id: string; title: string; companyName: string; recruiter: { id: string; email: string; companyName: string | null } | null };
}

const APP_STATUSES = [
  'APPLIED',
  'SHORTLISTED',
  'ASSESSMENT',
  'INTERVIEW',
  'OFFER',
  'REJECTED',
];

export function AdminRecruitersPanel({
  refreshSignal,
  onSelectUser,
  openRecruiterId,
}: {
  refreshSignal: number;
  onSelectUser?: (userId: string) => void;
  openRecruiterId?: string | null;
}) {
  // Multi-page navigation inside persistent sidebar:
  // Level 1: directory ('recruiters' or 'applications' tab)
  // Level 2: recruiter detail page (company profile + all jobs posted by that recruiter)
  // Level 3: job detail page (description + custom screening questions + all candidate applications)
  const [subTab, setSubTab] = useState<'recruiters' | 'applications'>('recruiters');
  const [selectedRecruiterId, setSelectedRecruiterId] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  const [recPageData, setRecPageData] = useState<RecruitersPageResponse | null>(null);
  const [recPage, setRecPage] = useState(1);
  const [recQueryInput, setRecQueryInput] = useState('');
  const [recQuery, setRecQuery] = useState('');

  const [recruiterDetail, setRecruiterDetail] = useState<RecruiterDetailResponse | null>(null);
  const [jobDetail, setJobDetail] = useState<AdminJobDetailResponse | null>(null);

  const [appsData, setAppsData] = useState<RecruiterAppsPageResponse | null>(null);
  const [appsPage, setAppsPage] = useState(1);
  const [appsQueryInput, setAppsQueryInput] = useState('');
  const [appsQuery, setAppsQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  // Applications are never listed all at once: they only load for one chosen recruiter, 10 per page.
  const [appsScope, setAppsScope] = useState('');
  const [appDetail, setAppDetail] = useState<ApplicationDetail | null>(null);
  const [editForm, setEditForm] = useState<{ displayName: string; companyName: string; companyDomain: string } | null>(null);

  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const recQs = new URLSearchParams({ page: String(recPage), limit: '15' });
      if (recQuery) recQs.set('q', recQuery);

      const rPromise = adminFetch<RecruitersPageResponse>('/admin/recruiters?' + recQs.toString());
      let aRes: RecruiterAppsPageResponse | null = null;
      if (appsScope) {
        const appQs = new URLSearchParams({ page: String(appsPage), limit: '10', recruiterId: appsScope });
        if (appsQuery) appQs.set('q', appsQuery);
        if (statusFilter !== 'ALL') appQs.set('status', statusFilter);
        aRes = await adminFetch<RecruiterAppsPageResponse>('/admin/recruiter-applications?' + appQs.toString());
      }
      const rRes = await rPromise;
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
  }, [appsPage, appsQuery, appsScope, recPage, recQuery, statusFilter]);

  const loadRecruiterPage = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const detail = await adminFetch<RecruiterDetailResponse>(`/admin/recruiters/${id}`);
      setRecruiterDetail(detail);
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to load recruiter profile.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadJobPage = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const detail = await adminFetch<AdminJobDetailResponse>(`/admin/jobs/${id}`);
      setJobDetail(detail);
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to load recruiter job detail.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory, refreshSignal]);

  useEffect(() => {
    if (selectedRecruiterId) void loadRecruiterPage(selectedRecruiterId);
  }, [loadRecruiterPage, refreshSignal, selectedRecruiterId]);

  useEffect(() => {
    if (selectedJobId) void loadJobPage(selectedJobId);
  }, [loadJobPage, refreshSignal, selectedJobId]);

  useEffect(() => {
    if (openRecruiterId) {
      setSelectedJobId(null);
      setSelectedRecruiterId(openRecruiterId);
    }
  }, [openRecruiterId]);

  const openRecruiter = (recruiterId: string) => {
    setSelectedJobId(null);
    setSelectedRecruiterId(recruiterId);
  };

  const openJob = (jobId: string, recruiterId?: string) => {
    if (recruiterId) setSelectedRecruiterId(recruiterId);
    setSelectedJobId(jobId);
  };

  const updateAppStatus = async (applicationId: string, status: string) => {
    setNotice(null);
    try {
      await adminFetch(`/admin/recruiter-applications/${applicationId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice({ tone: 'success', text: `Application updated to ${status}.` });
      if (selectedJobId) await loadJobPage(selectedJobId);
      if (selectedRecruiterId) await loadRecruiterPage(selectedRecruiterId);
      await loadDirectory();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update status.',
      });
    }
  };

  const updateJobApproval = async (
    jobId: string,
    approvalStatus: 'APPROVED' | 'REJECTED',
  ) => {
    setNotice(null);
    try {
      await adminFetch(`/admin/jobs/${jobId}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({
          approvalStatus,
          activateBoard: approvalStatus === 'APPROVED',
        }),
      });
      setNotice({
        tone: 'success',
        text:
          approvalStatus === 'APPROVED'
            ? 'Job approved — live on Job Board and unlocked for Recruiter.'
            : 'Job rejected — hidden from candidates and locked for Recruiter.',
      });
      if (selectedJobId) await loadJobPage(selectedJobId);
      if (selectedRecruiterId) await loadRecruiterPage(selectedRecruiterId);
      await loadDirectory();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update job approval.',
      });
    }
  };

  const openApplication = async (id: string) => {
    setNotice(null);
    try {
      setAppDetail(await adminFetch<ApplicationDetail>('/admin/recruiter-applications/' + id));
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to open application.' });
    }
  };

  const saveRecruiter = async (
    id: string,
    patch: { isActive?: boolean; jobsVisible?: boolean; displayName?: string; companyName?: string; companyDomain?: string },
    okText: string,
  ) => {
    setNotice(null);
    try {
      await adminFetch('/admin/recruiters/' + id, { method: 'PATCH', body: JSON.stringify(patch) });
      setNotice({ tone: 'success', text: okText });
      setEditForm(null);
      await loadRecruiterPage(id);
      await loadDirectory();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to update recruiter.' });
    }
  };

  const applicationDrawer = appDetail ? (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={() => setAppDetail(null)}>
      <aside
        className="h-full w-full max-w-md space-y-4 overflow-y-auto border-l border-zinc-800 bg-[#0c0c0e] p-5 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">{appDetail.profile.fullName}</h3>
            <p className="text-zinc-400">
              {appDetail.profile.currentDesignation || '—'} · applied for {appDetail.job.title} at {appDetail.job.companyName}
            </p>
          </div>
          <ActionButton variant="secondary" size="sm" onClick={() => setAppDetail(null)}>
            Close
          </ActionButton>
        </div>
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          Candidate contact details are personal data. Opening this view is recorded in the audit log.
        </p>
        <dl className="grid grid-cols-[110px_1fr] gap-y-1.5 text-zinc-300">
          <dt className="text-zinc-500">Email</dt>
          <dd className="break-all">{appDetail.profile.email || '—'}</dd>
          <dt className="text-zinc-500">Phone</dt>
          <dd>{appDetail.profile.phone || '—'}</dd>
          <dt className="text-zinc-500">Location</dt>
          <dd>{appDetail.profile.location || '—'}</dd>
          <dt className="text-zinc-500">Experience</dt>
          <dd>{appDetail.profile.experienceYears ?? '—'} yrs</dd>
          <dt className="text-zinc-500">LinkedIn</dt>
          <dd className="break-all">{appDetail.profile.linkedinUrl || '—'}</dd>
          <dt className="text-zinc-500">GitHub</dt>
          <dd className="break-all">{appDetail.profile.githubUrl || '—'}</dd>
          <dt className="text-zinc-500">Resume</dt>
          <dd>{appDetail.resume ? appDetail.resume.fileName : 'No resume attached'}</dd>
          <dt className="text-zinc-500">Status</dt>
          <dd>{appDetail.status}</dd>
        </dl>
        {appDetail.answers.length > 0 && (
          <div className="space-y-2">
            <h4 className="font-medium text-white">Screening answers</h4>
            {appDetail.answers.map((a) => (
              <div key={a.id} className="rounded-md border border-zinc-800 bg-zinc-950 p-2.5">
                <p className="text-zinc-400">{a.question}</p>
                <p className="mt-1 whitespace-pre-wrap text-zinc-100">{a.answer}</p>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  ) : null;

  // ==========================================================
  // LEVEL 3 PAGE: Recruiter Job -> Questions + Candidate Apps
  // ==========================================================
  if (selectedJobId && jobDetail) {
    const customQuestions = Array.isArray(jobDetail.customQuestions)
      ? jobDetail.customQuestions
      : [];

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

        {/* Connected Multi-Page Breadcrumbs */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => {
              setSelectedJobId(null);
              if (!selectedRecruiterId && jobDetail.recruiter?.id) {
                setSelectedRecruiterId(jobDetail.recruiter.id);
              }
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to {jobDetail.recruiter?.companyName || 'Recruiter'}
          </ActionButton>
          <span>/</span>
          <button
            type="button"
            onClick={() => {
              setSelectedJobId(null);
              setSelectedRecruiterId(null);
            }}
            className="hover:text-white"
          >
            All Recruiters
          </button>
          <span>/</span>
          <button
            type="button"
            onClick={() => setSelectedJobId(null)}
            className="hover:text-white"
          >
            {jobDetail.recruiter?.companyName || jobDetail.companyName}
          </button>
          <span>/</span>
          <span className="font-medium text-white">{jobDetail.title}</span>
        </div>

        {/* Job Header & Meta */}
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-white">{jobDetail.title}</h2>
                {jobDetail.approvalStatus === 'PENDING_APPROVAL' ? (
                  <StatusPill tone="warning" dot>Pending Admin Approval</StatusPill>
                ) : jobDetail.approvalStatus === 'REJECTED' ? (
                  <StatusPill tone="danger" dot>Rejected</StatusPill>
                ) : (
                  <StatusPill tone={jobDetail.isBoardActive ? 'success' : 'warning'} dot>
                    {jobDetail.isBoardActive ? 'Approved · Live' : 'Approved · Paused'}
                  </StatusPill>
                )}
                <StatusPill tone="info">{jobDetail.applicationMode}</StatusPill>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {jobDetail.approvalStatus !== 'APPROVED' && (
                  <ActionButton
                    variant="primary"
                    size="sm"
                    onClick={() => void updateJobApproval(jobDetail.id, 'APPROVED')}
                  >
                    Approve & Unlock Recruiter
                  </ActionButton>
                )}
                {jobDetail.approvalStatus !== 'REJECTED' && (
                  <ActionButton
                    variant="danger"
                    size="sm"
                    onClick={() => void updateJobApproval(jobDetail.id, 'REJECTED')}
                  >
                    Reject Job
                  </ActionButton>
                )}
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                {jobDetail.companyName} · {jobDetail.location || 'Remote'} ·{' '}
                {jobDetail.workMode || 'Hybrid'} · {jobDetail.employmentType || 'Internship'} · ₹
                {formatInr(jobDetail.salaryMin ?? 0)}
                {jobDetail.salaryMax ? `–₹${formatInr(jobDetail.salaryMax)}` : '+'}/mo
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Posted by {jobDetail.recruiter?.email || 'Recruiter'} on{' '}
                {formatDateTime(jobDetail.createdAt)}
              </p>
            </div>
            <div className="flex items-center gap-3 text-right">
              <div className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2">
                <p className="text-[10px] text-zinc-500">Applications</p>
                <p className="text-lg font-semibold text-emerald-400 tabular-nums">
                  {jobDetail._count.applications}
                </p>
              </div>
              <div className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2">
                <p className="text-[10px] text-zinc-500">Custom Qs</p>
                <p className="text-lg font-semibold text-sky-300 tabular-nums">
                  {customQuestions.length}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-3 text-xs text-zinc-300 whitespace-pre-wrap">
            {jobDetail.description}
          </div>

          {customQuestions.length > 0 && (
            <div className="space-y-2 pt-1">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                <ClipboardList className="h-3.5 w-3.5 text-sky-400" />
                Recruiter Custom Screening Questions ({customQuestions.length})
              </h3>
              <div className="grid gap-2 md:grid-cols-2">
                {customQuestions.map((cq, idx) => (
                  <div
                    key={cq.id}
                    className="rounded-md border border-zinc-800 bg-zinc-950/60 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-200">
                        {idx + 1}. {cq.label} {cq.required ? '*' : ''}
                      </span>
                      <StatusPill tone="neutral">{cq.type}</StatusPill>
                    </div>
                    {cq.options && cq.options.length > 0 && (
                      <p className="text-[11px] text-zinc-500">
                        Options: {cq.options.join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>

        {/* Candidates Applied to this Role */}
        <Panel className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-3.5">
            <h3 className="text-sm font-medium text-white">
              Applicants for {jobDetail.title} ({jobDetail.applications.length})
            </h3>
          </div>

          {jobDetail.applications.length === 0 ? (
            <p className="p-8 text-center text-xs text-zinc-500">
              No candidates have applied for this role yet.
            </p>
          ) : (
            <div className="divide-y divide-zinc-800/80">
              {jobDetail.applications.map((app) => (
                <div key={app.id} className="p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white">
                          {app.profile.fullName}
                        </span>
                        <span className="text-zinc-400">
                          {app.profile.email || app.user.email}
                          {app.profile.phone ? ` · ${app.profile.phone}` : ''}
                          {app.profile.location ? ` · ${app.profile.location}` : ''}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        Applied {formatRelativeTime(app.createdAt)} ·{' '}
                        {app.resume ? `Resume: ${app.resume.fileName}` : 'No resume attached'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {onSelectUser && (
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          onClick={() => onSelectUser(app.user.id)}
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          Inspect Candidate
                        </ActionButton>
                      )}
                      <select
                        value={app.status}
                        onChange={(e) => void updateAppStatus(app.id, e.target.value)}
                        className="h-8 rounded border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
                      >
                        {APP_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {app.profile.profileSkills?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {app.profile.profileSkills.map((ps) => (
                        <span
                          key={ps.skill.name}
                          className="rounded bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300"
                        >
                          {ps.skill.name}
                        </span>
                      ))}
                    </div>
                  )}

                  {app.answers && app.answers.length > 0 && (
                    <div className="rounded-md border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
                      <p className="text-[11px] font-medium text-zinc-400">
                        Submitted Screening Answers
                      </p>
                      {app.answers.map((ans) => (
                        <div key={ans.id} className="border-l-2 border-zinc-700 pl-2.5">
                          <div className="font-medium text-zinc-200">{ans.question}</div>
                          <div className="text-zinc-400 whitespace-pre-wrap">{ans.answer}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {(app.profile.linkedinUrl || app.profile.githubUrl || app.profile.portfolioUrl) && (
                    <div className="flex flex-wrap gap-3 text-[11px]">
                      {app.profile.linkedinUrl && (
                        <a
                          href={safeHref(app.profile.linkedinUrl) ?? '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                        >
                          LinkedIn <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {app.profile.githubUrl && (
                        <a
                          href={safeHref(app.profile.githubUrl) ?? '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                        >
                          GitHub <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {app.profile.portfolioUrl && (
                        <a
                          href={safeHref(app.profile.portfolioUrl) ?? '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                        >
                          Portfolio <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    );
  }

  // ==========================================================
  // LEVEL 2 PAGE: Recruiter Company Profile & Posted Jobs
  // ==========================================================
  if (selectedRecruiterId && recruiterDetail) {
    const rec = recruiterDetail.recruiter;
    const totalApps = rec.recruiterJobs.reduce(
      (sum, j) => sum + (j._count?.applications ?? 0),
      0,
    );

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

        {/* Connected Breadcrumb */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => {
              setSelectedRecruiterId(null);
              setSelectedJobId(null);
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Recruiters
          </ActionButton>
          <span>/</span>
          <span className="font-medium text-white">
            {rec.companyName || rec.companyDomain} ({rec.email})
          </span>
        </div>

        {/* Recruiter Profile Card */}
        <Panel className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Building2 className="h-5 w-5 text-sky-400" />
              <h2 className="text-lg font-semibold text-white">
                {rec.companyName || rec.companyDomain}
              </h2>
              <StatusPill tone="info">@{rec.companyDomain || 'company'}</StatusPill>
              <StatusPill tone={rec.isActive ? 'success' : 'danger'} dot>
                {rec.isActive ? 'Active' : 'Suspended'}
              </StatusPill>
            </div>
            <p className="text-xs text-zinc-400">
              Verified Work Email: <span className="font-mono text-zinc-200">{rec.email}</span> · Contact:{' '}
              {rec.displayName || '—'} · Joined {formatDateTime(rec.createdAt)}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="rounded-md border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-center">
              <p className="text-[10px] text-zinc-500">Posted Jobs</p>
              <p className="text-lg font-semibold text-white tabular-nums">
                {rec.recruiterJobs.length}
              </p>
            </div>
            <div className="rounded-md border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-center">
              <p className="text-[10px] text-zinc-500">Applicants</p>
              <p className="text-lg font-semibold text-emerald-400 tabular-nums">{totalApps}</p>
            </div>
            {onSelectUser && (
              <ActionButton variant="secondary" size="sm" onClick={() => onSelectUser(rec.id)}>
                Inspect Account Dossier →
              </ActionButton>
            )}
          </div>
        </Panel>

        {/* Manage this recruiter: suspend, show/hide jobs, edit company details */}
        <Panel className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-medium text-white">Manage recruiter</h3>
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() =>
                  void saveRecruiter(
                    rec.id,
                    { isActive: !rec.isActive },
                    rec.isActive ? 'Recruiter suspended and signed out.' : 'Recruiter reactivated.',
                  )
                }
              >
                {rec.isActive ? 'Suspend account' : 'Reactivate account'}
              </ActionButton>
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() => void saveRecruiter(rec.id, { jobsVisible: false }, 'All jobs of this recruiter are hidden from the board.')}
              >
                Hide all jobs
              </ActionButton>
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() => void saveRecruiter(rec.id, { jobsVisible: true }, 'All jobs of this recruiter are visible on the board.')}
              >
                Show all jobs
              </ActionButton>
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() =>
                  setEditForm(
                    editForm
                      ? null
                      : {
                          displayName: rec.displayName || '',
                          companyName: rec.companyName || '',
                          companyDomain: rec.companyDomain || '',
                        },
                  )
                }
              >
                {editForm ? 'Cancel edit' : 'Edit company details'}
              </ActionButton>
            </div>
          </div>
          {editForm && (
            <form
              className="grid gap-3 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                void saveRecruiter(rec.id, editForm, 'Recruiter details saved.');
              }}
            >
              {(['displayName', 'companyName', 'companyDomain'] as const).map((key) => (
                <label key={key} className="space-y-1 text-[11px] text-zinc-400">
                  {key === 'displayName' ? 'Contact name' : key === 'companyName' ? 'Company name' : 'Company domain'}
                  <input
                    value={editForm[key]}
                    onChange={(e) => setEditForm({ ...editForm, [key]: e.target.value })}
                    maxLength={key === 'companyName' ? 200 : 120}
                    className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
                  />
                </label>
              ))}
              <div className="sm:col-span-3">
                <ActionButton type="submit" variant="secondary" size="md">
                  Save changes
                </ActionButton>
              </div>
            </form>
          )}
          <p className="text-[11px] text-zinc-500">Every change here is written to the admin audit log.</p>
        </Panel>

        {/* Jobs Created by This Recruiter */}
        <Panel className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-3.5">
            <h3 className="flex items-center gap-2 text-sm font-medium text-white">
              <Briefcase className="h-4 w-4 text-zinc-400" />
              Job Boards Created by {rec.companyName || rec.email} ({rec.recruiterJobs.length})
            </h3>
            <span className="text-[11px] text-zinc-500">
              Click any job to inspect its questions & applicants
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800/80 bg-zinc-900/40 text-zinc-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Role & Location</th>
                  <th className="px-4 py-3 font-medium">Stipend / Salary</th>
                  <th className="px-4 py-3 font-medium">Apply Flow & Qs</th>
                  <th className="px-4 py-3 font-medium">Applicants</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {rec.recruiterJobs.map((job) => {
                  const qCount = Array.isArray(job.customQuestions) ? job.customQuestions.length : 0;
                  const expired = Boolean(
                    job.expiresAt && new Date(job.expiresAt).getTime() <= Date.now(),
                  );
                  return (
                    <tr
                      key={job.id}
                      onClick={() => openJob(job.id, rec.id)}
                      className="cursor-pointer hover:bg-zinc-900/50 transition"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-white hover:underline">{job.title}</div>
                        <div className="text-[11px] text-zinc-400">
                          {job.location || 'Remote'} · {job.workMode || 'Hybrid'} ·{' '}
                          {job.employmentType || 'Internship'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-emerald-400 font-medium tabular-nums">
                        ₹{formatInr(job.salaryMin ?? 0)}
                        {job.salaryMax ? `–${formatInr(job.salaryMax)}` : '+'}/mo
                      </td>
                      <td className="px-4 py-3 space-y-1">
                        <StatusPill tone={job.applicationMode === 'OUR_PLATFORM' ? 'success' : 'info'}>
                          {job.applicationMode}
                        </StatusPill>
                        {qCount > 0 && (
                          <div>
                            <StatusPill tone="neutral">{qCount} Custom Qs</StatusPill>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-semibold text-white tabular-nums">
                        {job._count.applications}
                      </td>
                      <td className="px-4 py-3">
                        {job.approvalStatus === 'PENDING_APPROVAL' ? (
                          <StatusPill tone="warning" dot>Pending Approval</StatusPill>
                        ) : job.approvalStatus === 'REJECTED' ? (
                          <StatusPill tone="danger" dot>Rejected</StatusPill>
                        ) : expired ? (
                          <StatusPill tone="danger">Expired</StatusPill>
                        ) : job.isBoardActive ? (
                          <StatusPill tone="success" dot>
                            Live
                          </StatusPill>
                        ) : (
                          <StatusPill tone="warning">Paused</StatusPill>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            openJob(job.id, rec.id);
                          }}
                        >
                          View Applicants →
                        </ActionButton>
                      </td>
                    </tr>
                  );
                })}
                {rec.recruiterJobs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-zinc-500">
                      This recruiter has not posted any jobs yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Applications under this recruiter: a short summary only. Candidate details open one at a time. */}
        <Panel className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 px-5 py-3.5">
            <h3 className="text-sm font-medium text-white">
              Applications overview ({recruiterDetail.applicationStats.reduce((a, s) => a + s.count, 0)})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {recruiterDetail.applicationStats.map((s) => (
                <StatusPill key={s.status} tone="neutral">
                  {s.status}: {s.count}
                </StatusPill>
              ))}
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  setAppsScope(rec.id);
                  setAppsPage(1);
                  setSubTab('applications');
                  setSelectedRecruiterId(null);
                  setSelectedJobId(null);
                }}
              >
                Browse applications (paged) →
              </ActionButton>
            </div>
          </div>
          <div className="divide-y divide-zinc-800/60">
            {recruiterDetail.recentApplications.map((app) => (
              <div key={app.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
                <div>
                  <span className="font-medium text-white">{app.profile.fullName}</span>
                  <span className="text-zinc-400"> applied for </span>
                  <button
                    type="button"
                    onClick={() => openJob(app.job.id, rec.id)}
                    className="font-medium text-sky-400 hover:underline"
                  >
                    {app.job.title}
                  </button>
                  <span className="text-zinc-500"> · {formatRelativeTime(app.createdAt)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill tone="info">{app.status}</StatusPill>
                  <ActionButton variant="ghost" size="sm" onClick={() => void openApplication(app.id)}>
                    View details
                  </ActionButton>
                </div>
              </div>
            ))}
            {recruiterDetail.recentApplications.length === 0 && (
              <p className="px-5 py-6 text-center text-xs text-zinc-500">No applications yet.</p>
            )}
          </div>
        </Panel>
        {applicationDrawer}
      </div>
    );
  }

  // ==========================================================
  // LEVEL 1 PAGE: Connected Recruiters Directory & Applications
  // ==========================================================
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

      {/* Default to Recruiters & Companies Directory (click any recruiter to drill down!) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900/70 p-1 text-xs">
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
            Applications
          </button>
        </div>
        <span className="text-[11px] text-zinc-500">
          Click any recruiter name to open their company jobs & applicants
        </span>
      </div>

      {subTab === 'recruiters' ? (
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
                  <th className="px-4 py-3 font-medium text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {(recPageData?.items ?? []).map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => openRecruiter(r.id)}
                    className="cursor-pointer hover:bg-zinc-900/50 transition"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-white hover:underline">
                        {r.companyName || r.companyDomain}{' '}
                        {r.displayName ? <span className="text-zinc-400">· {r.displayName}</span> : ''}
                      </div>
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
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          openRecruiter(r.id);
                        }}
                      >
                        Open Jobs & Apps →
                      </ActionButton>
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
              Page {recPageData?.page ?? 1} of {recPageData?.totalPages ?? 1} · {recPageData?.total ?? 0}{' '}
              total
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
      ) : (
        <Panel className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-zinc-800/80 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <select
                value={appsScope}
                onChange={(e) => {
                  setAppsScope(e.target.value);
                  setAppsPage(1);
                }}
                className="h-9 min-w-[240px] rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
              >
                <option value="">Choose a recruiter / company…</option>
                {(recPageData?.items ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {(r.companyName || r.companyDomain || 'Company') + ' · ' + r.email}
                  </option>
                ))}
              </select>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setAppsQuery(appsQueryInput.trim());
                  setAppsPage(1);
                }}
                className="flex gap-2"
              >
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                  <input
                    value={appsQueryInput}
                    onChange={(e) => setAppsQueryInput(e.target.value)}
                    placeholder="Candidate name or job title…"
                    className="h-9 w-64 rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
                  />
                </div>
                <ActionButton type="submit" variant="secondary" size="md">
                  Search
                </ActionButton>
              </form>
            </div>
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

          {!appsScope ? (
            <div className="px-4 py-12 text-center text-xs text-zinc-500">
              Applications are personal data, so they are never shown all together. Choose a recruiter above to see
              their applications (10 per page), then open one candidate at a time.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-800/80 bg-zinc-900/40 text-zinc-400">
                    <tr>
                      <th className="px-4 py-3 font-medium">Candidate</th>
                      <th className="px-4 py-3 font-medium">Applied role</th>
                      <th className="px-4 py-3 font-medium">Applied</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {(appsData?.items ?? []).map((app) => (
                      <tr key={app.id} className="hover:bg-zinc-900/40">
                        <td className="px-4 py-3">
                          <div className="font-medium text-white">{app.profile.fullName}</div>
                          <div className="text-[11px] text-zinc-400">{app.profile.currentDesignation || '—'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => openJob(app.job.id, app.job.recruiter?.id)}
                            className="text-left font-medium text-sky-400 hover:underline"
                          >
                            {app.job.title}
                          </button>
                          <div className="text-[11px] text-zinc-400">{app.job.companyName}</div>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-zinc-400">{formatRelativeTime(app.createdAt)}</td>
                        <td className="px-4 py-3">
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
                        <td className="px-4 py-3 text-right">
                          <ActionButton variant="secondary" size="sm" onClick={() => void openApplication(app.id)}>
                            View details
                          </ActionButton>
                        </td>
                      </tr>
                    ))}
                    {!loading && (!appsData || appsData.items.length === 0) && (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-zinc-500">
                          No applications match the current filters.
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
            </>
          )}
        </Panel>
      )}
      {applicationDrawer}
    </div>
  );
}
