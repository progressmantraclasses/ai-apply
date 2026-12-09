'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Info,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { JobApplicationMode } from '@applypilot/shared-types';
import { MIN_RECRUITER_STIPEND_INR } from '@applypilot/config';
import { AppGate } from '@/components/app-gate';
import { useAuth } from '@/components/providers';
import { Badge, Button, Card, Input, Skeleton, Textarea } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';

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
  expiresAt: string | null;
  createdAt: string;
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
  applications: Array<{
    id: string;
    status: string;
    createdAt: string;
    submittedAt: string | null;
    profile: {
      fullName: string;
      email: string | null;
      phone: string | null;
      location: string | null;
      linkedinUrl: string | null;
      githubUrl: string | null;
      currentDesignation: string | null;
      experienceYears: number | null;
      profileSkills: Array<{ skill: { name: string } }>;
    };
    resume: { id: string; fileName: string; fileType: string } | null;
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

        <Button
          className="w-full"
          onClick={() => void logout()}
        >
          Sign Out & Open Recruiter Login / Register
        </Button>
      </Card>
    </div>
  );
}

function RecruiterWorkspace() {
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<'MY_COMPANY' | 'ALL_BOARD'>('MY_COMPANY');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);

  const [showPostForm, setShowPostForm] = useState(false);
  const [editingJob, setEditingJob] = useState<RecruiterJobRow | null>(null);
  const [applicantsModalJobId, setApplicantsModalJobId] = useState<string | null>(null);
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

  const { data, isLoading } = useQuery({
    queryKey: ['recruiter-jobs', scope, q, page],
    queryFn: () => {
      const params = new URLSearchParams({
        scope,
        page: String(page),
        limit: '10',
      });
      if (q) params.set('q', q);
      return apiFetch<RecruiterJobsResponse>(`/recruiter/jobs?${params.toString()}`);
    },
  });

  const { data: applicantsData, isLoading: loadingApplicants } = useQuery({
    queryKey: ['recruiter-applicants', applicantsModalJobId],
    enabled: Boolean(applicantsModalJobId),
    queryFn: () => apiFetch<ApplicantsResponse>(`/recruiter/jobs/${applicantsModalJobId}/applicants`),
  });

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
    setEditingJob(null);
  };

  const openEditModal = (job: RecruiterJobRow) => {
    setEditingJob(job);
    setTitle(job.title);
    setCompanyName(job.companyName);
    setLocation(job.location || '');
    setWorkMode(job.workMode || 'Hybrid');
    setEmploymentType(job.employmentType || 'Internship');
    setSalaryMin(String(Math.max(MIN_RECRUITER_STIPEND_INR, job.salaryMin ?? MIN_RECRUITER_STIPEND_INR)));
    setSalaryMax(job.salaryMax ? String(job.salaryMax) : '');
    setApplicationMode(job.applicationMode);
    setApplicationUrl(job.applicationMode === 'EXTERNAL_PORTAL' ? job.applicationUrl : '');
    setExpiresAt(job.expiresAt ? job.expiresAt.slice(0, 10) : '');
    setDescription(job.description);
    setShowPostForm(true);
  };

  const saveJobMutation = useMutation({
    mutationFn: async () => {
      const minNum = Number(salaryMin);
      if (Number.isNaN(minNum) || minNum < MIN_RECRUITER_STIPEND_INR) {
        throw new Error(`Minimum stipend / salary must be at least ₹${MIN_RECRUITER_STIPEND_INR.toLocaleString('en-IN')}.`);
      }
      const maxNum = salaryMax.trim() ? Number(salaryMax.trim()) : null;
      const payload = {
        title: title.trim(),
        ...(companyName.trim() ? { companyName: companyName.trim() } : {}),
        description: description.trim(),
        location: location.trim() || null,
        workMode,
        employmentType,
        salaryMin: minNum,
        salaryMax: maxNum,
        applicationMode,
        ...(applicationMode === 'EXTERNAL_PORTAL' ? { applicationUrl: applicationUrl.trim() } : {}),
        ...(expiresAt.trim() ? { expiresAt: expiresAt.trim() } : {}),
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
        text: editingJob ? 'Job posting updated cleanly.' : 'Job posted to the live ApplyPilot Job Board!',
      });
      void queryClient.invalidateQueries({ queryKey: ['recruiter-jobs'] });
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
            Post openings with at least ₹20,000/month, collect applicants directly on ApplyPilot or send to your company portal, and manage your multi-page listings.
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
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Company Openings</p>
          <p className="mt-1 text-2xl font-bold">{data?.recruiter?.companyJobsCount ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Total Platform Applicants</p>
          <p className="mt-1 text-2xl font-bold text-primary">{data?.recruiter?.totalApplicants ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Verified Work Email</p>
          <p className="mt-1 truncate text-sm font-semibold">{data?.recruiter?.email || '—'}</p>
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

      {/* Multi-page Listing Controls */}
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
            My Company Jobs
          </button>
          <button
            type="button"
            onClick={() => {
              setScope('ALL_BOARD');
              setPage(1);
            }}
            className={
              scope === 'ALL_BOARD'
                ? 'rounded-md bg-card px-4 py-1.5 text-xs font-semibold shadow-sm'
                : 'rounded-md px-4 py-1.5 text-xs font-medium text-muted-foreground'
            }
          >
            All Active Job Board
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
              placeholder="Search jobs..."
              className="pl-9"
            />
          </div>
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>
      </Card>

      {/* Multi-page Job Table */}
      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : !data?.items?.length ? (
          <div className="p-10 text-center space-y-2">
            <p className="font-semibold">No job postings in this view yet</p>
            <p className="text-sm text-muted-foreground">
              Click <strong>Post Hiring Role</strong> to publish your first opening (minimum ₹20,000/month).
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="py-3 pl-4 pr-3">Role / Company</th>
                  <th className="py-3 pr-3">Stipend / Salary</th>
                  <th className="py-3 pr-3">Apply Flow</th>
                  <th className="py-3 pr-3">Applicants</th>
                  <th className="py-3 pr-3">Status / Deadline</th>
                  <th className="py-3 pr-4 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((job) => {
                  const expired = Boolean(job.expiresAt && new Date(job.expiresAt).getTime() <= Date.now());
                  return (
                    <tr key={job.id}>
                      <td className="py-3 pl-4 pr-3">
                        <div className="font-semibold">{job.title}</div>
                        <div className="text-xs text-muted-foreground">
                          {job.companyName} · {job.location || 'Remote'} · {job.employmentType || 'Role'}
                        </div>
                      </td>
                      <td className="py-3 pr-3 font-medium text-emerald-600 dark:text-emerald-400">
                        ₹{(job.salaryMin ?? 0).toLocaleString('en-IN')}
                        {job.salaryMax ? `–₹${job.salaryMax.toLocaleString('en-IN')}` : '+'}
                      </td>
                      <td className="py-3 pr-3">
                        <Badge tone={job.applicationMode === 'OUR_PLATFORM' ? 'green' : 'blue'}>
                          {job.applicationMode === 'OUR_PLATFORM' ? 'On ApplyPilot' : 'Company Portal'}
                        </Badge>
                      </td>
                      <td className="py-3 pr-3">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setApplicantsModalJobId(job.id)}
                          disabled={scope === 'ALL_BOARD'}
                        >
                          <Users className="h-3.5 w-3.5" />
                          {job._count?.applications ?? 0} Applicants
                        </Button>
                      </td>
                      <td className="py-3 pr-3 text-xs">
                        <Badge tone={job.isBoardActive && !expired ? 'green' : 'red'}>
                          {expired ? 'Expired' : job.isBoardActive ? 'Active' : 'Paused'}
                        </Badge>
                        {job.expiresAt && (
                          <div className="mt-1 text-muted-foreground">
                            Ends {new Date(job.expiresAt).toLocaleDateString('en-IN')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-right">
                        {scope === 'MY_COMPANY' ? (
                          <div className="inline-flex gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => openEditModal(job)}>
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={deleteJobMutation.isPending}
                              onClick={() => {
                                if (confirm(`Delete "${job.title}"?`)) {
                                  deleteJobMutation.mutate(job.id);
                                }
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <a
                            href={job.applicationUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            View <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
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
            <span className="text-muted-foreground">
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

      {/* POST / EDIT JOB MODAL */}
      {showPostForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <Card className="max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">
                {editingJob ? 'Edit Hiring Role' : 'Post New Hiring Role (Min ₹20,000/mo)'}
              </h2>
              <button onClick={() => setShowPostForm(false)} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveJobMutation.mutate();
              }}
              className="space-y-4 text-sm"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Role Title *</label>
                  <Input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Full Stack Engineering Intern"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Startup / Company Name</label>
                  <Input
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Your Startup"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Location</label>
                  <Input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Bengaluru / Remote"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">Work Mode</label>
                    <select
                      value={workMode}
                      onChange={(e) => setWorkMode(e.target.value)}
                      className="h-10 w-full rounded-lg border border-border bg-background px-2 text-xs"
                    >
                      <option value="Hybrid">Hybrid</option>
                      <option value="Remote">Remote</option>
                      <option value="On-site">On-site</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">Job Type</label>
                    <select
                      value={employmentType}
                      onChange={(e) => setEmploymentType(e.target.value)}
                      className="h-10 w-full rounded-lg border border-border bg-background px-2 text-xs"
                    >
                      <option value="Internship">Internship</option>
                      <option value="Full-time">Full-time</option>
                      <option value="Part-time">Part-time</option>
                      <option value="Contract">Contract</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Min Monthly Stipend / Salary (INR, min ₹20,000) *
                  </label>
                  <Input
                    type="number"
                    required
                    min={20000}
                    value={salaryMin}
                    onChange={(e) => setSalaryMin(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Max Stipend / Salary (optional)
                  </label>
                  <Input
                    type="number"
                    min={20000}
                    value={salaryMax}
                    onChange={(e) => setSalaryMax(e.target.value)}
                    placeholder="e.g. 35000"
                  />
                </div>
              </div>

              {/* Application Mode Choice */}
              <div className="space-y-2 rounded-lg border border-border p-3">
                <label className="block text-xs font-semibold">Where should candidates apply?</label>
                <div className="grid gap-2 sm:grid-cols-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setApplicationMode('OUR_PLATFORM')}
                    className={
                      applicationMode === 'OUR_PLATFORM'
                        ? 'rounded-lg border-2 border-primary bg-primary/10 p-3 text-left font-medium'
                        : 'rounded-lg border border-border p-3 text-left text-muted-foreground'
                    }
                  >
                    <div className="font-semibold text-foreground">Take Applications on ApplyPilot</div>
                    <div className="mt-0.5">Candidates apply 1-click here; view resumes inside Recruiter Hub.</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setApplicationMode('EXTERNAL_PORTAL')}
                    className={
                      applicationMode === 'EXTERNAL_PORTAL'
                        ? 'rounded-lg border-2 border-primary bg-primary/10 p-3 text-left font-medium'
                        : 'rounded-lg border border-border p-3 text-left text-muted-foreground'
                    }
                  >
                    <div className="font-semibold text-foreground">Apply on Our Company Portal</div>
                    <div className="mt-0.5">Redirects candidates to your external career/ATS form URL.</div>
                  </button>
                </div>

                {applicationMode === 'EXTERNAL_PORTAL' && (
                  <div className="pt-2">
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Company Career / Application URL *
                    </label>
                    <Input
                      type="url"
                      required
                      value={applicationUrl}
                      onChange={(e) => setApplicationUrl(e.target.value)}
                      placeholder="https://careers.yourcompany.com/apply"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Application Deadline Date (optional — defaults to 30 days)
                </label>
                <Input
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Job Description & Skills *
                </label>
                <Textarea
                  required
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe tech stack, responsibilities, perks, and expectations..."
                />
              </div>

              <div className="flex gap-2">
                <Button type="button" variant="outline" className="flex-1" onClick={() => setShowPostForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" className="flex-1" disabled={saveJobMutation.isPending}>
                  <CheckCircle2 className="h-4 w-4" />
                  {saveJobMutation.isPending ? 'Publishing...' : editingJob ? 'Save Changes' : 'Publish Role'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* APPLICANTS MODAL */}
      {applicantsModalJobId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <Card className="max-h-[85vh] w-full max-w-3xl overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-lg font-bold">
                  Applicants — {applicantsData?.job?.title || 'Loading...'}
                </h3>
                <p className="text-xs text-muted-foreground">
                  Review candidate profiles, skills, resumes, and update hiring stages.
                </p>
              </div>
              <button onClick={() => setApplicantsModalJobId(null)} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>

            {loadingApplicants ? (
              <Skeleton className="h-32 w-full" />
            ) : !applicantsData?.applications?.length ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No candidates have applied on ApplyPilot for this role yet.
              </p>
            ) : (
              <div className="space-y-3">
                {applicantsData.applications.map((app) => (
                  <div
                    key={app.id}
                    className="rounded-xl border border-border p-4 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-bold">{app.profile.fullName}</span>
                        <span className="ml-2 text-muted-foreground">
                          {app.profile.email || '—'} · {app.profile.phone || '—'} ·{' '}
                          {app.profile.location || '—'}
                        </span>
                      </div>
                      <select
                        value={app.status}
                        onChange={(e) =>
                          updateApplicantStatusMutation.mutate({
                            appId: app.id,
                            status: e.target.value,
                          })
                        }
                        className="h-8 rounded-lg border border-border bg-background px-2 text-xs font-medium"
                      >
                        <option value="APPLIED">APPLIED</option>
                        <option value="SHORTLISTED">SHORTLISTED</option>
                        <option value="INTERVIEW">INTERVIEW</option>
                        <option value="OFFER">OFFER</option>
                        <option value="REJECTED">REJECTED</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {app.profile.profileSkills.slice(0, 10).map((s) => (
                        <Badge key={s.skill.name} tone="neutral">
                          {s.skill.name}
                        </Badge>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                      <span>Resume: {app.resume?.fileName || 'No resume attached'}</span>
                      {app.profile.linkedinUrl && (
                        <a
                          href={app.profile.linkedinUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary hover:underline"
                        >
                          LinkedIn ↗
                        </a>
                      )}
                      {app.profile.githubUrl && (
                        <a
                          href={app.profile.githubUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary hover:underline"
                        >
                          GitHub ↗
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
