'use client';

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Briefcase,
  Building2,
  CheckCircle2,
  ClipboardList,
  Edit3,
  ExternalLink,
  Info,
  Plus,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type { CustomQuestionField, JobApplicationMode, JobApprovalStatus } from '@applypilot/shared-types';
import { MIN_RECRUITER_STIPEND_INR } from '@applypilot/config';
import { AppGate } from '@/components/app-gate';
import { useAuth } from '@/components/providers';
import { RecruiterFormBuilder } from '@/components/recruiter-form-builder';
import { Badge, Button, Card, Input, Skeleton, Textarea } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';

interface RecruiterJobRow {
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
  applicationMode: JobApplicationMode;
  applicationUrl: string;
  atsPlatform: string | null;
  isBoardActive: boolean;
  approvalStatus?: JobApprovalStatus;
  approvalNotes?: string | null;
  expiresAt: string | null;
  createdAt: string;
  customQuestions?: CustomQuestionField[] | null;
  _count?: { applications: number; automationSessions: number };
}

interface RecruiterJobsResponse {
  items: RecruiterJobRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  recruiter: {
    email: string;
    companyDomain: string | null;
    companyName: string | null;
    companyJobsCount: number;
    totalApplicants: number;
  };
}

interface ApplicantsResponse {
  job: RecruiterJobRow;
  analytics: {
    totalApplicants: number;
    avgMatchScore: number;
    statusCounts: Record<string, number>;
    shortlistedCount: number;
    interviewCount: number;
    offerCount: number;
    rejectedCount: number;
    topApplicantSkills: Array<{ name: string; count: number }>;
  };
  applications: Array<{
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
      linkedinUrl: string | null;
      githubUrl: string | null;
      portfolioUrl: string | null;
      currentDesignation: string | null;
      experienceYears: number | null;
      expectedSalary: string | null;
      noticePeriod: string | null;
      profileSkills: Array<{ skill: { name: string } }>;
      educations?: Array<{ institution: string; degree: string; fieldOfStudy?: string | null }>;
      experiences?: Array<{ company: string; designation: string }>;
    };
    resume: { id: string; fileName: string; fileType: string } | null;
    answers: Array<{
      id: string;
      question: string;
      questionType: string;
      answer: string;
      createdAt: string;
    }>;
    analysis: {
      matchScore: number;
      matchedSkills: string[];
      missingSkills: string[];
      locationMatch: boolean;
      hasLinks: boolean;
    };
  }>;
}

interface RecruiterAnalyticsResponse {
  totalJobs: number;
  activeJobs: number;
  totalApplicants: number;
  avgMatchScore: number;
  avgExperienceYears: number;
  shortlistRate: number;
  statusBreakdown: Record<string, number>;
  topCandidateSkills: Array<{ name: string; count: number }>;
  jobsBreakdown: Array<{
    id: string;
    title: string;
    companyName: string;
    approvalStatus?: JobApprovalStatus;
    applicationMode: string;
    salaryMin: number | null;
    customQuestionsCount: number;
    applicationsCount: number;
    shortlistedCount: number;
    interviewCount: number;
    offerCount: number;
    rejectedCount: number;
    avgMatchScore: number;
  }>;
  recentApplicants: Array<{
    applicationId: string;
    jobId: string;
    jobTitle: string;
    candidateName: string;
    candidateEmail: string | null;
    status: string;
    matchScore: number;
    skills: string[];
    answersCount: number;
    createdAt: string;
  }>;
}

export default function RecruiterPage() {
  return (
    <AppGate>
      <RecruiterHubGate />
    </AppGate>
  );
}

function RecruiterHubGate() {
  const { user, logout } = useAuth();

  if (user?.role === 'RECRUITER' || user?.role === 'ADMIN') {
    return <RecruiterWorkspace />;
  }

  return (
    <div className="mx-auto max-w-lg py-10">
      <Card className="p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold">Recruiter Portal Access</h1>
            <p className="text-xs text-muted-foreground">
              Separate from the Candidate dashboard
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-blue-500/25 bg-blue-500/10 p-3 text-xs text-blue-700 dark:text-blue-300 flex gap-2">
          <Info className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            You are currently signed in as a Candidate ({user?.email}). Recruiter login & registration (Email + OTP) lives outside the dashboard on the main auth screen.
          </span>
        </div>

        <Button className="w-full" onClick={() => void logout()}>
          Sign Out & Open Recruiter Login / Register
        </Button>
      </Card>
    </div>
  );
}

function RecruiterWorkspace() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'jobs' | 'analytics'>('jobs');
  const [scope, setScope] = useState<'MY_COMPANY' | 'MY_POSTS'>('MY_COMPANY');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);

  const [showPostForm, setShowPostForm] = useState(false);
  const [editingJob, setEditingJob] = useState<RecruiterJobRow | null>(null);
  const [applicantsModalJobId, setApplicantsModalJobId] = useState<string | null>(null);
  const [appStatusFilter, setAppStatusFilter] = useState('ALL');
  const [appSort, setAppSort] = useState<'match' | 'newest'>('match');
  const [feedback, setFeedback] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  // Post / Edit form state
  const [title, setTitle] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [location, setLocation] = useState('Bengaluru');
  const [workMode, setWorkMode] = useState('Hybrid');
  const [employmentType, setEmploymentType] = useState('Internship');
  const [salaryMin, setSalaryMin] = useState('20000');
  const [salaryMax, setSalaryMax] = useState('');
  const [applicationMode, setApplicationMode] = useState<JobApplicationMode>('OUR_PLATFORM');
  const [applicationUrl, setApplicationUrl] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [description, setDescription] = useState('');
  const [customQuestions, setCustomQuestions] = useState<CustomQuestionField[]>([]);

  const { data, isLoading } = useQuery({
    queryKey: ['recruiter-jobs', scope, q, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        scope,
        page: String(page),
        limit: '15',
      });
      if (q) qs.set('q', q);
      return apiFetch<RecruiterJobsResponse>(`/recruiter/jobs?${qs.toString()}`);
    },
  });

  const { data: analyticsData, isLoading: loadingAnalytics } = useQuery({
    queryKey: ['recruiter-analytics'],
    queryFn: () => apiFetch<RecruiterAnalyticsResponse>('/recruiter/analytics'),
  });

  const { data: applicantsData, isLoading: loadingApplicants } = useQuery({
    queryKey: ['recruiter-applicants', applicantsModalJobId],
    enabled: Boolean(applicantsModalJobId),
    queryFn: () =>
      apiFetch<ApplicantsResponse>(`/recruiter/jobs/${applicantsModalJobId}/applicants`),
  });

  const filteredApplicants = useMemo(() => {
    const list = applicantsData?.applications ?? [];
    const byStatus =
      appStatusFilter === 'ALL' ? list : list.filter((a) => a.status === appStatusFilter);
    return [...byStatus].sort((a, b) => {
      if (appSort === 'match') {
        return b.analysis.matchScore - a.analysis.matchScore;
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [appSort, appStatusFilter, applicantsData?.applications]);

  const resetForm = () => {
    setTitle('');
    setCompanyName(data?.recruiter?.companyName || '');
    setLocation('Bengaluru');
    setWorkMode('Hybrid');
    setEmploymentType('Internship');
    setSalaryMin('20000');
    setSalaryMax('');
    setApplicationMode('OUR_PLATFORM');
    setApplicationUrl('');
    setExpiresAt('');
    setDescription('');
    setCustomQuestions([]);
    setEditingJob(null);
  };

  const openEdit = (job: RecruiterJobRow) => {
    setEditingJob(job);
    setTitle(job.title);
    setCompanyName(job.companyName);
    setLocation(job.location || '');
    setWorkMode(job.workMode || 'Hybrid');
    setEmploymentType(job.employmentType || 'Internship');
    setSalaryMin(String(job.salaryMin || 20000));
    setSalaryMax(job.salaryMax ? String(job.salaryMax) : '');
    setApplicationMode(job.applicationMode);
    setApplicationUrl(job.applicationMode === 'EXTERNAL_PORTAL' ? job.applicationUrl : '');
    setExpiresAt(job.expiresAt ? job.expiresAt.slice(0, 10) : '');
    setDescription(job.description);
    setCustomQuestions(Array.isArray(job.customQuestions) ? job.customQuestions : []);
    setShowPostForm(true);
  };

  const saveJobMutation = useMutation({
    mutationFn: async () => {
      const sMin = Number(salaryMin);
      if (Number.isNaN(sMin) || sMin < MIN_RECRUITER_STIPEND_INR) {
        throw new Error(
          `Minimum stipend / salary must be at least ₹${MIN_RECRUITER_STIPEND_INR.toLocaleString('en-IN')}.`,
        );
      }
      const payload = {
        title: title.trim(),
        ...(companyName.trim() ? { companyName: companyName.trim() } : {}),
        description: description.trim(),
        location: location.trim() || null,
        employmentType: employmentType.trim() || 'Internship',
        workMode: workMode.trim() || 'Hybrid',
        salaryMin: sMin,
        salaryMax: salaryMax.trim() ? Number(salaryMax) : null,
        currency: 'INR',
        applicationMode,
        applicationUrl: applicationMode === 'EXTERNAL_PORTAL' ? applicationUrl.trim() : '',
        expiresAt: expiresAt.trim() || null,
        customQuestions: customQuestions.filter((q) => q.label.trim().length > 0),
      };

      if (editingJob) {
        return apiFetch(`/recruiter/jobs/${editingJob.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch('/recruiter/jobs', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setShowPostForm(false);
      resetForm();
      setFeedback({
        tone: 'green',
        text: editingJob
          ? 'Job & screening form updated.'
          : 'Submitted for Admin approval! Once Admin approves this job on the Job Board, it will go live to candidates and unlock Applicant Screening & Job Management.',
      });
      void queryClient.invalidateQueries({ queryKey: ['recruiter-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['recruiter-analytics'] });
      void queryClient.invalidateQueries({ queryKey: ['job-board'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to save job posting.',
      });
    },
  });

  const deleteJobMutation = useMutation({
    mutationFn: (jobId: string) => apiFetch(`/recruiter/jobs/${jobId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setFeedback({ tone: 'green', text: 'Job posting deleted.' });
      void queryClient.invalidateQueries({ queryKey: ['recruiter-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['recruiter-analytics'] });
      void queryClient.invalidateQueries({ queryKey: ['job-board'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to delete job.',
      });
    },
  });

  const updateApplicantStatusMutation = useMutation({
    mutationFn: ({ appId, status }: { appId: string; status: string }) =>
      apiFetch(`/recruiter/applications/${appId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['recruiter-applicants', applicantsModalJobId] });
      void queryClient.invalidateQueries({ queryKey: ['recruiter-analytics'] });
    },
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Building2 className="h-6 w-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight">
              {data?.recruiter?.companyName || 'Recruiter Hiring Hub'}
            </h1>
            {data?.recruiter?.companyDomain && (
              <Badge tone="blue">@{data.recruiter.companyDomain}</Badge>
            )}
            <Badge tone="green">Min Stipend: ₹20,000/mo</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage only your company&apos;s recruiter openings, design custom Google Forms screening questions with live preview, and analyze applicants.
          </p>
        </div>

        <Button
          onClick={() => {
            resetForm();
            setShowPostForm(true);
          }}
        >
          <Plus className="h-4 w-4" />
          Post Hiring Role
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Company Openings</p>
          <p className="mt-1 text-2xl font-bold">{data?.recruiter?.companyJobsCount ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Total Applicants</p>
          <p className="mt-1 text-2xl font-bold text-primary">{data?.recruiter?.totalApplicants ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Avg Candidate Match</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {analyticsData?.avgMatchScore ?? 0}%
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Shortlist Progression</p>
          <p className="mt-1 text-2xl font-bold">{analyticsData?.shortlistRate ?? 0}%</p>
        </Card>
      </div>

      {feedback && (
        <div
          className={
            feedback.tone === 'green'
              ? 'rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300'
              : 'rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300'
          }
        >
          {feedback.text}
        </div>
      )}

      {/* Workspace Tabs: Recruiter Jobs vs Application Analysis */}
      <div className="inline-flex rounded-xl border border-border bg-muted p-1">
        <button
          type="button"
          onClick={() => setActiveTab('jobs')}
          className={
            activeTab === 'jobs'
              ? 'flex items-center gap-1.5 rounded-lg bg-card px-4 py-2 text-xs font-semibold shadow-sm'
              : 'flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-muted-foreground'
          }
        >
          <Briefcase className="h-3.5 w-3.5" />
          Recruiter Job Postings ({data?.recruiter?.companyJobsCount ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('analytics')}
          className={
            activeTab === 'analytics'
              ? 'flex items-center gap-1.5 rounded-lg bg-card px-4 py-2 text-xs font-semibold shadow-sm'
              : 'flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-muted-foreground'
          }
        >
          <BarChart3 className="h-3.5 w-3.5" />
          Applications Analysis & Funnel
        </button>
      </div>

      {activeTab === 'jobs' ? (
        <>
          {/* Scope strictly limited to Recruiter Postings */}
          <Card className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="inline-flex rounded-lg border border-border bg-muted p-1">
              <button
                type="button"
                onClick={() => {
                  setScope('MY_COMPANY');
                  setPage(1);
                }}
                className={
                  scope === 'MY_COMPANY'
                    ? 'rounded-md bg-card px-4 py-1.5 text-xs font-semibold shadow-sm'
                    : 'rounded-md px-4 py-1.5 text-xs font-medium text-muted-foreground'
                }
              >
                All Company Recruiter Jobs
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('MY_POSTS');
                  setPage(1);
                }}
                className={
                  scope === 'MY_POSTS'
                    ? 'rounded-md bg-card px-4 py-1.5 text-xs font-semibold shadow-sm'
                    : 'rounded-md px-4 py-1.5 text-xs font-medium text-muted-foreground'
                }
              >
                Posted by Me Only
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setQ(searchInput.trim());
                setPage(1);
              }}
              className="flex gap-2 max-w-sm w-full"
            >
              <div className="relative flex-1">
                <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search your recruiter jobs..."
                  className="pl-9"
                />
              </div>
              <Button type="submit" variant="secondary">
                Search
              </Button>
            </form>
          </Card>

          <Card className="overflow-hidden">
            {isLoading ? (
              <div className="p-6 space-y-3">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : !data?.items?.length ? (
              <div className="p-10 text-center space-y-2">
                <p className="font-semibold">No recruiter job postings yet</p>
                <p className="text-sm text-muted-foreground">
                  Click <strong>Post Hiring Role</strong> to publish your first opening (minimum ₹20,000/month) with optional custom screening questions.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                      <th className="py-3 pl-4 pr-3">Role / Company</th>
                      <th className="py-3 pr-3">Stipend / Salary</th>
                      <th className="py-3 pr-3">Apply Flow & Questions</th>
                      <th className="py-3 pr-3">Applicants</th>
                      <th className="py-3 pr-3">Status / Deadline</th>
                      <th className="py-3 pr-4 text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.items.map((job) => {
                      const expired = Boolean(job.expiresAt && new Date(job.expiresAt).getTime() <= Date.now());
                      const qCount = Array.isArray(job.customQuestions) ? job.customQuestions.length : 0;
                      const isApproved = (job.approvalStatus ?? 'APPROVED') === 'APPROVED';
                      return (
                        <tr key={job.id}>
                          <td className="py-3 pl-4 pr-3">
                            <div className="font-semibold">{job.title}</div>
                            <div className="text-xs text-muted-foreground">
                              {job.companyName} · {job.location || 'Remote'} · {job.employmentType || 'Role'}
                            </div>
                            {job.approvalNotes && job.approvalStatus === 'REJECTED' && (
                              <div className="mt-0.5 text-[11px] text-red-500">
                                Admin note: {job.approvalNotes}
                              </div>
                            )}
                          </td>
                          <td className="py-3 pr-3 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                            ₹{job.salaryMin ? job.salaryMin.toLocaleString('en-IN') : '—'}
                            {job.salaryMax ? `–${job.salaryMax.toLocaleString('en-IN')}` : '+'} / mo
                          </td>
                          <td className="py-3 pr-3 space-y-1">
                            {job.applicationMode === 'OUR_PLATFORM' ? (
                              <Badge tone="green">Apply on ApplyJobs</Badge>
                            ) : (
                              <Badge tone="blue">External Portal</Badge>
                            )}
                            {qCount > 0 && (
                              <div>
                                <Badge tone="neutral">
                                  <ClipboardList className="mr-1 h-3 w-3" />
                                  {qCount} Custom Q{qCount === 1 ? '' : 's'}
                                </Badge>
                              </div>
                            )}
                          </td>
                          <td className="py-3 pr-3">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!isApproved}
                              title={
                                isApproved
                                  ? 'Inspect and analyze applicants'
                                  : 'Unlocks after Admin approves this job on the Job Board'
                              }
                              onClick={() => {
                                setAppStatusFilter('ALL');
                                setApplicantsModalJobId(job.id);
                              }}
                            >
                              <Users className="h-3.5 w-3.5" />
                              {isApproved ? `Analyze (${job._count?.applications ?? 0})` : 'Locked'}
                            </Button>
                          </td>
                          <td className="py-3 pr-3 text-xs">
                            {job.approvalStatus === 'PENDING_APPROVAL' ? (
                              <Badge tone="amber">Pending Admin Approval</Badge>
                            ) : job.approvalStatus === 'REJECTED' ? (
                              <Badge tone="red">Rejected by Admin</Badge>
                            ) : expired ? (
                              <Badge tone="red">Expired</Badge>
                            ) : job.isBoardActive ? (
                              <Badge tone="green">
                                Approved · Live{job.expiresAt ? ` · til ${job.expiresAt.slice(0, 10)}` : ''}
                              </Badge>
                            ) : (
                              <Badge tone="amber">Paused</Badge>
                            )}
                          </td>
                          <td className="py-3 pr-4 text-right">
                            <div className="flex justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={!isApproved}
                                title={
                                  isApproved
                                    ? 'Edit job'
                                    : 'Unlocks after Admin approves this job on the Job Board'
                                }
                                onClick={() => openEdit(job)}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={!isApproved}
                                title={
                                  isApproved
                                    ? 'Delete job'
                                    : 'Deletion unlocks only after Admin approves this job'
                                }
                                onClick={() => {
                                  if (confirm(`Delete "${job.title}"?`)) {
                                    deleteJobMutation.mutate(job.id);
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-red-500" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {data && data.totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  ← Previous
                </Button>
                <span>
                  Page {data.page} of {data.totalPages} ({data.total} jobs)
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= data.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next →
                </Button>
              </div>
            )}
          </Card>
        </>
      ) : (
        /* APPLICATION ANALYSIS & HIRING FUNNEL TAB */
        <div className="space-y-6">
          {loadingAnalytics ? (
            <Skeleton className="h-64 w-full" />
          ) : !analyticsData ? null : (
            <>
              <div className="grid gap-6 lg:grid-cols-2">
                {/* Pipeline Funnel */}
                <Card className="p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold flex items-center gap-2">
                      <TrendingUp className="h-4 w-4 text-primary" />
                      Hiring Pipeline Breakdown
                    </h3>
                    <span className="text-xs text-muted-foreground">
                      Avg Exp: {analyticsData.avgExperienceYears} yrs
                    </span>
                  </div>
                  <div className="space-y-3">
                    {(['APPLIED', 'SHORTLISTED', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED'] as const).map(
                      (stage) => {
                        const cnt = analyticsData.statusBreakdown[stage] ?? 0;
                        const pct =
                          analyticsData.totalApplicants > 0
                            ? Math.round((cnt / analyticsData.totalApplicants) * 100)
                            : 0;
                        return (
                          <div key={stage} className="space-y-1 text-xs">
                            <div className="flex justify-between font-medium">
                              <span>{stage}</span>
                              <span className="tabular-nums text-muted-foreground">
                                {cnt} ({pct}%)
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                              <div
                                className={
                                  stage === 'OFFER'
                                    ? 'h-full bg-emerald-500'
                                    : stage === 'REJECTED'
                                      ? 'h-full bg-red-500/80'
                                      : stage === 'INTERVIEW' || stage === 'SHORTLISTED'
                                        ? 'h-full bg-primary'
                                        : 'h-full bg-sky-500/80'
                                }
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      },
                    )}
                  </div>
                </Card>

                {/* Top Skills Among Applicants */}
                <Card className="p-5 space-y-4">
                  <h3 className="text-sm font-semibold flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-primary" />
                    Top Candidate Skills in Applicant Pool
                  </h3>
                  {analyticsData.topCandidateSkills.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-8 text-center">
                      No applicant skill data yet — skills populate automatically when candidates apply.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {analyticsData.topCandidateSkills.map((sk) => (
                        <div
                          key={sk.name}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs"
                        >
                          <span className="font-medium">{sk.name}</span>
                          <Badge tone="blue">{sk.count}</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              {/* Per-Job Funnel Table */}
              <Card className="overflow-hidden">
                <div className="border-b border-border p-4">
                  <h3 className="text-sm font-semibold">Role-by-Role Applicant Performance</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="py-3 px-4">Role</th>
                        <th className="py-3 px-3">Questions</th>
                        <th className="py-3 px-3">Total Apps</th>
                        <th className="py-3 px-3">Shortlisted+</th>
                        <th className="py-3 px-3">Interviews</th>
                        <th className="py-3 px-3">Offers</th>
                        <th className="py-3 px-3">Avg Match</th>
                        <th className="py-3 px-4 text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {analyticsData.jobsBreakdown.map((jb) => (
                        <tr key={jb.id}>
                          <td className="py-3 px-4 font-semibold">{jb.title}</td>
                          <td className="py-3 px-3">{jb.customQuestionsCount}</td>
                          <td className="py-3 px-3 tabular-nums font-medium">{jb.applicationsCount}</td>
                          <td className="py-3 px-3 tabular-nums text-primary">{jb.shortlistedCount}</td>
                          <td className="py-3 px-3 tabular-nums">{jb.interviewCount}</td>
                          <td className="py-3 px-3 tabular-nums text-emerald-600 dark:text-emerald-400">
                            {jb.offerCount}
                          </td>
                          <td className="py-3 px-3">
                            <Badge tone={jb.avgMatchScore >= 70 ? 'green' : 'amber'}>
                              {jb.avgMatchScore}%
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={(jb.approvalStatus ?? 'APPROVED') !== 'APPROVED'}
                              onClick={() => {
                                setAppStatusFilter('ALL');
                                setApplicantsModalJobId(jb.id);
                              }}
                            >
                              {(jb.approvalStatus ?? 'APPROVED') === 'APPROVED'
                                ? 'Screen Candidates'
                                : 'Pending Admin Approval'}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      {/* POST / EDIT JOB MODAL WITH GOOGLE-FORMS CUSTOM QUESTION BUILDER & LIVE PREVIEW */}
      {showPostForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <Card className="max-h-[92vh] w-full max-w-6xl overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-lg font-bold">
                  {editingJob ? `Edit: ${editingJob.title}` : 'Post Startup / Recruiter Opening'}
                </h3>
                <p className="text-xs text-muted-foreground">
                  Minimum stipend/salary is ₹20,000/month. Build optional Google Forms-style custom questions with real-time Live Preview below.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowPostForm(false);
                  resetForm();
                }}
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveJobMutation.mutate();
              }}
              className="space-y-6"
            >
              {/* Core Job Details */}
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Job / Internship Title *</label>
                    <Input
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Full-Stack Developer Intern"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Startup / Company Name</label>
                    <Input
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder={data?.recruiter?.companyName || 'Acme AI'}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Application Deadline</label>
                    <Input
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-5">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">
                      Min Stipend (₹/mo) *
                    </label>
                    <Input
                      type="number"
                      min={20000}
                      required
                      value={salaryMin}
                      onChange={(e) => setSalaryMin(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Max Stipend (₹/mo)</label>
                    <Input
                      type="number"
                      min={20000}
                      value={salaryMax}
                      onChange={(e) => setSalaryMax(e.target.value)}
                      placeholder="Optional"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Location</label>
                    <Input
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="Bengaluru / Remote"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Work Mode</label>
                    <select
                      value={workMode}
                      onChange={(e) => setWorkMode(e.target.value)}
                      className="h-10 w-full rounded-lg border border-border bg-background px-2.5 text-sm"
                    >
                      <option value="Hybrid">Hybrid</option>
                      <option value="Remote">Remote</option>
                      <option value="On-site">On-site</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Employment Type</label>
                    <select
                      value={employmentType}
                      onChange={(e) => setEmploymentType(e.target.value)}
                      className="h-10 w-full rounded-lg border border-border bg-background px-2.5 text-sm"
                    >
                      <option value="Internship">Internship</option>
                      <option value="Full-time">Full-time</option>
                      <option value="Contract">Contract</option>
                    </select>
                  </div>
                </div>

                {/* Apply Mode */}
                <div className="grid gap-3 md:grid-cols-2 items-start">
                  <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
                    <label className="text-xs font-semibold text-foreground">
                      Where should candidates apply? *
                    </label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setApplicationMode('OUR_PLATFORM')}
                        className={
                          applicationMode === 'OUR_PLATFORM'
                            ? 'rounded-lg border-2 border-primary bg-primary/10 p-2.5 text-left text-xs'
                            : 'rounded-lg border border-border bg-card p-2.5 text-left text-xs'
                        }
                      >
                        <div className="font-semibold">Apply on ApplyJobs</div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Collect profiles, resumes & custom question answers here.
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setApplicationMode('EXTERNAL_PORTAL')}
                        className={
                          applicationMode === 'EXTERNAL_PORTAL'
                            ? 'rounded-lg border-2 border-primary bg-primary/10 p-2.5 text-left text-xs'
                            : 'rounded-lg border border-border bg-card p-2.5 text-left text-xs'
                        }
                      >
                        <div className="font-semibold">Apply on Company Portal</div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Redirect candidates to your startup careers link.
                        </p>
                      </button>
                    </div>
                    {applicationMode === 'EXTERNAL_PORTAL' && (
                      <Input
                        type="url"
                        required
                        value={applicationUrl}
                        onChange={(e) => setApplicationUrl(e.target.value)}
                        placeholder="https://careers.yourstartup.com/roles/intern"
                      />
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">
                      Role Description & Required Skills *
                    </label>
                    <Textarea
                      rows={4}
                      required
                      minLength={10}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Responsibilities, tech stack (e.g. React, TypeScript, Node.js, PostgreSQL), internship duration..."
                    />
                  </div>
                </div>
              </div>

              {/* Google Forms Custom Question Builder + Live Preview */}
              <div className="border-t border-border pt-5">
                <RecruiterFormBuilder
                  questions={customQuestions}
                  onChange={setCustomQuestions}
                  previewMeta={{
                    title,
                    companyName: companyName || data?.recruiter?.companyName || '',
                    location,
                    workMode,
                    employmentType,
                    salaryMin,
                    salaryMax,
                    applicationMode,
                    description,
                  }}
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowPostForm(false);
                    resetForm();
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saveJobMutation.isPending}>
                  <CheckCircle2 className="h-4 w-4" />
                  {saveJobMutation.isPending ? 'Publishing...' : editingJob ? 'Save Changes' : 'Publish Role'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* APPLICANTS SCREENING & ANALYSIS MODAL */}
      {applicantsModalJobId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <Card className="max-h-[90vh] w-full max-w-4xl overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-lg font-bold">
                  Applicant Screening & Analysis — {applicantsData?.job?.title || 'Loading...'}
                </h3>
                <p className="text-xs text-muted-foreground">
                  Skill match scoring, matched/missing requirements, screening answers, and stage control.
                </p>
              </div>
              <button onClick={() => setApplicantsModalJobId(null)} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>

            {applicantsData?.analytics && (
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <div className="text-[11px] text-muted-foreground">Total Applicants</div>
                  <div className="text-xl font-bold">{applicantsData.analytics.totalApplicants}</div>
                </div>
                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <div className="text-[11px] text-muted-foreground">Average Match Score</div>
                  <div className="text-xl font-bold text-primary">
                    {applicantsData.analytics.avgMatchScore}%
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <div className="text-[11px] text-muted-foreground">Shortlisted / Interview</div>
                  <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400">
                    {applicantsData.analytics.shortlistedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <div className="text-[11px] text-muted-foreground">Top Skill in Pool</div>
                  <div className="text-sm font-bold truncate mt-1">
                    {applicantsData.analytics.topApplicantSkills[0]
                      ? `${applicantsData.analytics.topApplicantSkills[0].name} (${applicantsData.analytics.topApplicantSkills[0].count})`
                      : '—'}
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <select
                  value={appStatusFilter}
                  onChange={(e) => setAppStatusFilter(e.target.value)}
                  className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs"
                >
                  <option value="ALL">All Stages</option>
                  <option value="APPLIED">APPLIED</option>
                  <option value="SHORTLISTED">SHORTLISTED</option>
                  <option value="ASSESSMENT">ASSESSMENT</option>
                  <option value="INTERVIEW">INTERVIEW</option>
                  <option value="OFFER">OFFER</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
                <select
                  value={appSort}
                  onChange={(e) => setAppSort(e.target.value as 'match' | 'newest')}
                  className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs"
                >
                  <option value="match">Sort by Best Match %</option>
                  <option value="newest">Sort by Newest Applied</option>
                </select>
              </div>
              <span className="text-xs text-muted-foreground">
                Showing {filteredApplicants.length} candidate(s)
              </span>
            </div>

            {loadingApplicants ? (
              <Skeleton className="h-32 w-full" />
            ) : filteredApplicants.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No candidates match this filter yet.
              </p>
            ) : (
              <div className="space-y-4">
                {filteredApplicants.map((app) => (
                  <div
                    key={app.id}
                    className="rounded-xl border border-border p-4 space-y-3 text-xs bg-card"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold">{app.profile.fullName}</span>
                          <Badge
                            tone={
                              app.analysis.matchScore >= 75
                                ? 'green'
                                : app.analysis.matchScore >= 50
                                  ? 'amber'
                                  : 'red'
                            }
                          >
                            {app.analysis.matchScore}% Match
                          </Badge>
                          {typeof app.profile.experienceYears === 'number' && (
                            <Badge tone="neutral">{app.profile.experienceYears} yrs exp</Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-muted-foreground">
                          {app.profile.email || app.user.email} · {app.profile.phone || '—'} ·{' '}
                          {app.profile.location || '—'}
                          {app.profile.currentDesignation ? ` · ${app.profile.currentDesignation}` : ''}
                        </p>
                      </div>

                      <select
                        value={app.status}
                        onChange={(e) =>
                          updateApplicantStatusMutation.mutate({
                            appId: app.id,
                            status: e.target.value,
                          })
                        }
                        className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs font-medium"
                      >
                        <option value="APPLIED">APPLIED</option>
                        <option value="SHORTLISTED">SHORTLISTED</option>
                        <option value="ASSESSMENT">ASSESSMENT</option>
                        <option value="INTERVIEW">INTERVIEW</option>
                        <option value="OFFER">OFFER</option>
                        <option value="REJECTED">REJECTED</option>
                      </select>
                    </div>

                    {/* Skill Match Analysis */}
                    <div className="grid gap-2 sm:grid-cols-2 rounded-lg bg-muted/40 p-3">
                      <div>
                        <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                          Matched Skills:
                        </span>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {app.analysis.matchedSkills.length > 0 ? (
                            app.analysis.matchedSkills.map((sk) => (
                              <Badge key={sk} tone="green">
                                {sk}
                              </Badge>
                            ))
                          ) : (
                            <span className="text-muted-foreground">See full skill tags below</span>
                          )}
                        </div>
                      </div>
                      <div>
                        <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          Missing Job Keywords:
                        </span>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {app.analysis.missingSkills.length > 0 ? (
                            app.analysis.missingSkills.map((sk) => (
                              <Badge key={sk} tone="amber">
                                {sk}
                              </Badge>
                            ))
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400">None detected</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* All Candidate Profile Skills */}
                    {app.profile.profileSkills.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {app.profile.profileSkills.slice(0, 12).map((s) => (
                          <Badge key={s.skill.name} tone="neutral">
                            {s.skill.name}
                          </Badge>
                        ))}
                      </div>
                    )}

                    {/* Custom Question Answers */}
                    {app.answers && app.answers.length > 0 && (
                      <div className="rounded-lg border border-border bg-background/70 p-3 space-y-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Screening Question Answers ({app.answers.length})
                        </div>
                        <div className="space-y-2">
                          {app.answers.map((ans) => (
                            <div key={ans.id} className="border-l-2 border-primary/50 pl-2.5">
                              <div className="font-medium text-foreground">{ans.question}</div>
                              <div className="text-muted-foreground whitespace-pre-wrap">{ans.answer}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3 text-muted-foreground pt-1">
                      <span>Resume: {app.resume?.fileName || 'No resume attached'}</span>
                      {app.profile.linkedinUrl && (
                        <a
                          href={safeHref(app.profile.linkedinUrl) ?? '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          LinkedIn <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {app.profile.githubUrl && (
                        <a
                          href={safeHref(app.profile.githubUrl) ?? '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          GitHub <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {app.profile.portfolioUrl && (
                        <a
                          href={safeHref(app.profile.portfolioUrl) ?? '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          Portfolio <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
