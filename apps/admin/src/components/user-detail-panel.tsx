'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Briefcase,
  CheckCircle2,
  Chrome,
  FileText,
  Gift,
  Globe,
  KeyRound,
  ShieldAlert,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type { AiKeySummaryDto, BillingCycle, PlanCode } from '@applypilot/shared-types';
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

export interface FullUserDossier {
  id: string;
  email: string;
  role: 'USER' | 'ADMIN';
  authProvider: 'LOCAL' | 'GOOGLE';
  googleId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  lastWebSeenAt: string | null;
  lastExtensionSeenAt: string | null;
  lastClientSurface: string | null;
  createdAt: string;
  updatedAt: string;
  activeRefreshTokensCount: number;
  clientSurface: {
    lastClientSurface: string | null;
    lastWebSeenAt: string | null;
    lastExtensionSeenAt: string | null;
    activeWebNow: boolean;
    activeExtensionNow: boolean;
    usesWeb: boolean;
    usesExtension: boolean;
    extensionPlatforms: string[];
    extensionAutofillCount: number;
  };
  settings: { automationMode: string; aiProvider: string } | null;
  aiKeySummary: AiKeySummaryDto;
  profiles: Array<{
    id: string;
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
    isDefault: boolean;
    educations: Array<{
      id: string;
      institution: string;
      degree: string;
      fieldOfStudy: string | null;
      startDate: string | null;
      endDate: string | null;
      grade: string | null;
    }>;
    experiences: Array<{
      id: string;
      company: string;
      designation: string;
      employmentType: string | null;
      startDate: string | null;
      endDate: string | null;
      isCurrent: boolean;
    }>;
    projects: Array<{
      id: string;
      title: string;
      description: string | null;
      projectUrl: string | null;
    }>;
    certifications: Array<{ id: string; name: string; issuer: string | null }>;
    achievements: Array<{ id: string; title: string }>;
    profileSkills: Array<{ skill: { name: string } }>;
  }>;
  resumes: Array<{
    id: string;
    fileName: string;
    fileType: string;
    fileSize: number;
    storagePath: string;
    parseStatus: string;
    isDefault: boolean;
    createdAt: string;
  }>;
  subscriptions: Array<{
    id: string;
    planCode: PlanCode;
    billingCycle: BillingCycle;
    status: string;
    amountInr: number;
    startsAt: string;
    endsAt: string;
    autoRenew: boolean;
    createdAt: string;
  }>;
  payments: Array<{
    id: string;
    gateway: string;
    planCode: PlanCode;
    billingCycle: BillingCycle;
    amountInr: number;
    status: string;
    gatewayOrderId: string;
    gatewayPaymentId: string | null;
    createdAt: string;
  }>;
  applications: Array<{
    id: string;
    status: string;
    applicationUrl: string;
    sourcePlatform: string;
    submittedAt: string | null;
    createdAt: string;
    job: { title: string; companyName: string; location: string | null };
    _count: { answers: number };
  }>;
  automationSessions: Array<{
    id: string;
    platform: string;
    sessionStatus: string;
    executionLog: Record<string, unknown> | null;
    startedAt: string;
    completedAt: string | null;
    job: { title: string; companyName: string };
  }>;
  jobMatches: Array<{
    id: string;
    matchScore: number;
    matchedSkills: string[];
    missingSkills: string[];
    job: { title: string; companyName: string; location: string | null };
  }>;
  notifications: Array<{
    id: string;
    type: string;
    title: string;
    message: string;
    isRead: boolean;
    createdAt: string;
  }>;
  aiGenerations: Array<{
    id: string;
    provider: string;
    model: string;
    taskType: string;
    createdAt: string;
  }>;
  _count: {
    profiles: number;
    resumes: number;
    applications: number;
    automationSessions: number;
    aiGenerations: number;
    jobMatches: number;
    payments: number;
  };
}

export function UserDetailPanel({
  userId,
  currentAdminId,
  onBack,
  onUpdated,
  refreshSignal,
}: {
  userId: string;
  currentAdminId: string;
  onBack: () => void;
  onUpdated?: () => void;
  refreshSignal?: number;
}) {
  const [dossier, setDossier] = useState<FullUserDossier | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [sectionTab, setSectionTab] = useState<'all' | 'profile' | 'extension' | 'ai' | 'billing'>('all');

  const [showGrantModal, setShowGrantModal] = useState(false);
  const [grantPlan, setGrantPlan] = useState<PlanCode>('PRO');
  const [grantCycle, setGrantCycle] = useState<BillingCycle>('THREE_MONTH_PASS');
  const [grantDays, setGrantDays] = useState('');
  const [grantNotes, setGrantNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const loadDossier = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFetch<FullUserDossier>(`/admin/users/${userId}`);
      setDossier(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load user details.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadDossier();
  }, [loadDossier, refreshSignal]);

  async function toggleActive() {
    if (!dossier) return;
    setBusy(true);
    setNotice(null);
    try {
      await adminFetch(`/admin/users/${dossier.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !dossier.isActive }),
      });
      setNotice({
        tone: 'success',
        text: `Account ${dossier.isActive ? 'suspended' : 'reactivated'}.`,
      });
      await loadDossier();
      onUpdated?.();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Update failed' });
    } finally {
      setBusy(false);
    }
  }

  async function toggleRole() {
    if (!dossier) return;
    const nextRole = dossier.role === 'ADMIN' ? 'USER' : 'ADMIN';
    setBusy(true);
    setNotice(null);
    try {
      await adminFetch(`/admin/users/${dossier.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      setNotice({ tone: 'success', text: `Role changed to ${nextRole}.` });
      await loadDossier();
      onUpdated?.();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Role update failed' });
    } finally {
      setBusy(false);
    }
  }

  async function submitGrant(e: React.FormEvent) {
    e.preventDefault();
    if (!dossier) return;
    setBusy(true);
    setNotice(null);
    try {
      const parsedDays = grantDays.trim() ? Number(grantDays.trim()) : undefined;
      await adminFetch(`/admin/users/${dossier.id}/grant-plan`, {
        method: 'POST',
        body: JSON.stringify({
          planCode: grantPlan,
          billingCycle: grantCycle,
          ...(parsedDays && !Number.isNaN(parsedDays) ? { durationDays: parsedDays } : {}),
          ...(grantNotes.trim() ? { notes: grantNotes.trim() } : {}),
        }),
      });
      setShowGrantModal(false);
      setGrantDays('');
      setGrantNotes('');
      setNotice({
        tone: 'success',
        text: `Granted ${grantPlan} (${grantCycle.replace(/_/g, ' ').toLowerCase()}).`,
      });
      await loadDossier();
      onUpdated?.();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Grant failed' });
    } finally {
      setBusy(false);
    }
  }

  if (loading && !dossier) {
    return (
      <div className="space-y-4">
        <ActionButton variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Users
        </ActionButton>
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel className="h-36 animate-pulse" />
          <Panel className="h-36 animate-pulse" />
        </div>
        <Panel className="h-64 animate-pulse" />
      </div>
    );
  }

  if (error || !dossier) {
    return (
      <div className="space-y-4">
        <ActionButton variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Users
        </ActionButton>
        <Panel className="p-6 text-sm text-red-400">{error || 'User not found.'}</Panel>
      </div>
    );
  }

  const activeSub = dossier.subscriptions.find(
    (s) => s.status === 'ACTIVE' && new Date(s.endsAt).getTime() > Date.now(),
  );
  const totalSpentInr = dossier.payments
    .filter((p) => p.status === 'COMPLETED')
    .reduce((acc, p) => acc + p.amountInr, 0);
  const isSelf = currentAdminId === dossier.id;
  const primaryProfile = dossier.profiles[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Header */}
      <div className="flex flex-col gap-4 border-b border-zinc-800/80 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Users
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-700 bg-zinc-800 text-xs font-semibold text-zinc-200">
              {(dossier.displayName || dossier.email).slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight text-white">
                  {dossier.displayName || dossier.email}
                </h2>
                <StatusPill tone={dossier.isActive ? 'success' : 'danger'} dot>
                  {dossier.isActive ? 'Active' : 'Suspended'}
                </StatusPill>
                <StatusPill tone={dossier.role === 'ADMIN' ? 'warning' : 'neutral'}>
                  {dossier.role}
                </StatusPill>
                <StatusPill tone={dossier.authProvider === 'GOOGLE' ? 'info' : 'neutral'}>
                  {dossier.authProvider === 'GOOGLE' ? 'Google' : 'Email'}
                </StatusPill>
                <StatusPill tone={activeSub ? 'success' : 'neutral'}>
                  {activeSub ? `${activeSub.planCode}` : 'Free'}
                </StatusPill>
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                {dossier.email} · Joined {formatDateTime(dossier.createdAt)} · Last login{' '}
                {formatRelativeTime(dossier.lastLoginAt)}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ActionButton variant="primary" size="sm" onClick={() => setShowGrantModal(true)}>
            <Gift className="h-3.5 w-3.5" />
            Grant Plan
          </ActionButton>
          {!isSelf && (
            <>
              <ActionButton variant="secondary" size="sm" disabled={busy} onClick={() => void toggleRole()}>
                {dossier.role === 'ADMIN' ? 'Demote' : 'Make Admin'}
              </ActionButton>
              <ActionButton
                variant={dossier.isActive ? 'danger' : 'secondary'}
                size="sm"
                disabled={busy}
                onClick={() => void toggleActive()}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                {dossier.isActive ? 'Suspend' : 'Activate'}
              </ActionButton>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={cn(
            'rounded-md border px-3.5 py-2.5 text-xs',
            notice.tone === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-300',
          )}
        >
          {notice.text}
        </div>
      )}

      {/* Client Surface Telemetry: Chrome Extension vs Web */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-zinc-950 text-zinc-300">
                <Chrome className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-medium text-white">Chrome Extension</h3>
                <p className="text-xs text-zinc-500">Autofill, ATS detection & AI Q&A</p>
              </div>
            </div>
            {dossier.clientSurface.activeExtensionNow ? (
              <StatusPill tone="success" dot>
                Online now
              </StatusPill>
            ) : dossier.clientSurface.usesExtension ? (
              <StatusPill tone="info" dot>
                Active user
              </StatusPill>
            ) : (
              <StatusPill tone="neutral">Unused</StatusPill>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4 border-t border-zinc-800/80 pt-3 text-xs">
            <div>
              <p className="text-zinc-500">Last seen</p>
              <p className="mt-0.5 font-medium tabular-nums text-zinc-200">
                {formatDateTime(dossier.clientSurface.lastExtensionSeenAt)}
              </p>
            </div>
            <div>
              <p className="text-zinc-500">Autofill sessions</p>
              <p className="mt-0.5 font-medium tabular-nums text-zinc-200">
                {dossier.clientSurface.extensionAutofillCount}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-zinc-500 mr-1">Platforms:</span>
            {dossier.clientSurface.extensionPlatforms.length ? (
              dossier.clientSurface.extensionPlatforms.map((plat) => (
                <span
                  key={plat}
                  className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-300"
                >
                  {plat}
                </span>
              ))
            ) : (
              <span className="text-zinc-500">None recorded</span>
            )}
          </div>
        </Panel>

        <Panel className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-zinc-950 text-zinc-300">
                <Globe className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-medium text-white">Web Dashboard</h3>
                <p className="text-xs text-zinc-500">Profile, resumes, job search & billing</p>
              </div>
            </div>
            {dossier.clientSurface.activeWebNow ? (
              <StatusPill tone="success" dot>
                Online now
              </StatusPill>
            ) : dossier.clientSurface.usesWeb ? (
              <StatusPill tone="info" dot>
                Active user
              </StatusPill>
            ) : (
              <StatusPill tone="neutral">Unused</StatusPill>
            )}
          </div>

          <div className="grid grid-cols-3 gap-4 border-t border-zinc-800/80 pt-3 text-xs">
            <div>
              <p className="text-zinc-500">Last seen</p>
              <p className="mt-0.5 font-medium tabular-nums text-zinc-200">
                {formatDateTime(dossier.clientSurface.lastWebSeenAt)}
              </p>
            </div>
            <div>
              <p className="text-zinc-500">Latest surface</p>
              <p className="mt-0.5 font-medium text-zinc-200">
                {dossier.clientSurface.lastClientSurface || '—'}
              </p>
            </div>
            <div>
              <p className="text-zinc-500">Open sessions</p>
              <p className="mt-0.5 font-medium tabular-nums text-zinc-200">
                {dossier.activeRefreshTokensCount}
              </p>
            </div>
          </div>

          <div className="text-xs text-zinc-500">
            Active plan:{' '}
            <span className="text-zinc-200">
              {activeSub
                ? `${activeSub.planCode} (${activeSub.billingCycle.replace(/_/g, ' ')}) until ${formatDateTime(activeSub.endsAt)}`
                : 'Free tier'}
            </span>
          </div>
        </Panel>
      </div>

      {/* Key Metrics Strip */}
      <Panel className="grid divide-y divide-zinc-800/80 sm:grid-cols-3 sm:divide-x sm:divide-y-0 lg:grid-cols-6">
        {[
          { label: 'Applications', value: dossier._count.applications },
          { label: 'Ext Autofills', value: dossier._count.automationSessions },
          { label: 'AI Calls', value: dossier._count.aiGenerations },
          { label: 'Resumes', value: dossier._count.resumes },
          { label: 'Job Matches', value: dossier._count.jobMatches },
          { label: 'Total Paid', value: `₹${formatInr(totalSpentInr)}` },
        ].map((item) => (
          <div key={item.label} className="px-4 py-3.5">
            <p className="text-[11px] font-medium text-zinc-500">{item.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-white">{item.value}</p>
          </div>
        ))}
      </Panel>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-zinc-800/80">
        {(
          [
            { id: 'all', label: 'All Activity' },
            { id: 'profile', label: `Profile & Resumes (${dossier.profiles.length})` },
            { id: 'extension', label: `Extension & Apps (${dossier.automationSessions.length})` },
            { id: 'ai', label: `AI Keys & Logs (${dossier.aiGenerations.length})` },
            { id: 'billing', label: `Billing & Alerts (${dossier.payments.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSectionTab(t.id)}
            className={cn(
              'border-b-2 px-3 py-2 text-xs font-medium transition',
              sectionTab === t.id
                ? 'border-zinc-100 text-white'
                : 'border-transparent text-zinc-400 hover:text-zinc-200',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* PROFILE & RESUMES */}
      {(sectionTab === 'all' || sectionTab === 'profile') && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-medium text-white">
                <UserCheck className="h-4 w-4 text-zinc-400" />
                Candidate Profile
              </h3>
              {primaryProfile?.isDefault && <StatusPill tone="success">Default</StatusPill>}
            </div>

            {primaryProfile ? (
              <div className="space-y-4 text-xs">
                <div className="grid gap-3 rounded-md border border-zinc-800/80 bg-zinc-950/60 p-3.5 sm:grid-cols-2">
                  <div>
                    <span className="text-zinc-500">Full Name</span>
                    <p className="mt-0.5 font-medium text-zinc-200">{primaryProfile.fullName}</p>
                  </div>
                  <div>
                    <span className="text-zinc-500">Phone</span>
                    <p className="mt-0.5 text-zinc-200">{primaryProfile.phone || '—'}</p>
                  </div>
                  <div>
                    <span className="text-zinc-500">Location</span>
                    <p className="mt-0.5 text-zinc-200">{primaryProfile.location || '—'}</p>
                  </div>
                  <div>
                    <span className="text-zinc-500">Designation</span>
                    <p className="mt-0.5 text-zinc-200">{primaryProfile.currentDesignation || '—'}</p>
                  </div>
                  <div>
                    <span className="text-zinc-500">Experience</span>
                    <p className="mt-0.5 tabular-nums text-zinc-200">
                      {primaryProfile.experienceYears ?? 0} yrs
                    </p>
                  </div>
                  <div>
                    <span className="text-zinc-500">CTC / Notice</span>
                    <p className="mt-0.5 text-zinc-200">
                      {primaryProfile.expectedSalary || '—'} / {primaryProfile.noticePeriod || '—'}
                    </p>
                  </div>
                  <div className="sm:col-span-2 truncate">
                    <span className="text-zinc-500">LinkedIn: </span>
                    <span className="text-zinc-300">{primaryProfile.linkedinUrl || '—'}</span>
                  </div>
                </div>

                <div>
                  <p className="mb-2 font-medium text-zinc-400">
                    Skills ({primaryProfile.profileSkills.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {primaryProfile.profileSkills.length ? (
                      primaryProfile.profileSkills.map((ps) => (
                        <span
                          key={ps.skill.name}
                          className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-300"
                        >
                          {ps.skill.name}
                        </span>
                      ))
                    ) : (
                      <span className="text-zinc-500">No skills added.</span>
                    )}
                  </div>
                </div>

                <div>
                  <p className="mb-2 font-medium text-zinc-400">
                    Experience ({primaryProfile.experiences.length})
                  </p>
                  <div className="space-y-2">
                    {primaryProfile.experiences.length ? (
                      primaryProfile.experiences.map((exp) => (
                        <div
                          key={exp.id}
                          className="flex items-center justify-between rounded-md border border-zinc-800/80 bg-zinc-950/60 px-3 py-2"
                        >
                          <div>
                            <p className="font-medium text-zinc-200">
                              {exp.designation} · {exp.company}
                            </p>
                            <p className="text-zinc-500">
                              {exp.startDate || '?'} — {exp.isCurrent ? 'Present' : exp.endDate || '?'}
                            </p>
                          </div>
                          {exp.employmentType ? (
                            <StatusPill tone="neutral">{exp.employmentType}</StatusPill>
                          ) : null}
                        </div>
                      ))
                    ) : (
                      <span className="text-zinc-500">None added.</span>
                    )}
                  </div>
                </div>

                <div>
                  <p className="mb-2 font-medium text-zinc-400">
                    Education ({primaryProfile.educations.length})
                  </p>
                  <div className="space-y-2">
                    {primaryProfile.educations.length ? (
                      primaryProfile.educations.map((edu) => (
                        <div
                          key={edu.id}
                          className="rounded-md border border-zinc-800/80 bg-zinc-950/60 px-3 py-2"
                        >
                          <p className="font-medium text-zinc-200">{edu.institution}</p>
                          <p className="text-zinc-500">
                            {edu.degree}
                            {edu.fieldOfStudy ? ` · ${edu.fieldOfStudy}` : ''} ({edu.startDate || '?'} –{' '}
                            {edu.endDate || '?'})
                          </p>
                        </div>
                      ))
                    ) : (
                      <span className="text-zinc-500">None added.</span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-zinc-500">No candidate profile yet.</p>
            )}
          </Panel>

          <div className="space-y-6">
            <Panel className="p-5 space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-medium text-white">
                <FileText className="h-4 w-4 text-zinc-400" />
                Resumes ({dossier.resumes.length})
              </h3>
              <div className="divide-y divide-zinc-800/80 text-xs">
                {dossier.resumes.length ? (
                  dossier.resumes.map((r) => (
                    <div key={r.id} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-zinc-200">{r.fileName}</p>
                        <p className="text-zinc-500">
                          {r.fileType} · {Math.round(r.fileSize / 1024)} KB ·{' '}
                          {formatDateTime(r.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {r.isDefault && <StatusPill tone="success">Default</StatusPill>}
                        <StatusPill tone={r.parseStatus === 'PARSED' ? 'neutral' : 'warning'}>
                          {r.parseStatus}
                        </StatusPill>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-zinc-500">No resumes uploaded.</p>
                )}
              </div>
            </Panel>

            <Panel className="p-5 space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-medium text-white">
                <Sparkles className="h-4 w-4 text-zinc-400" />
                Top Job Matches ({dossier.jobMatches.length})
              </h3>
              <div className="divide-y divide-zinc-800/80 text-xs max-h-72 overflow-y-auto">
                {dossier.jobMatches.length ? (
                  dossier.jobMatches.slice(0, 10).map((jm) => (
                    <div key={jm.id} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                      <div className="min-w-0 pr-3">
                        <p className="truncate font-medium text-zinc-200">
                          {jm.job.title} · {jm.job.companyName}
                        </p>
                        <p className="text-zinc-500">{jm.job.location || 'Unspecified'}</p>
                      </div>
                      <StatusPill tone={jm.matchScore >= 75 ? 'success' : 'neutral'}>
                        {jm.matchScore}%
                      </StatusPill>
                    </div>
                  ))
                ) : (
                  <p className="text-zinc-500">No job matches scored yet.</p>
                )}
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* EXTENSION & APPLICATIONS */}
      {(sectionTab === 'all' || sectionTab === 'extension') && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel className="p-5 space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-medium text-white">
              <Chrome className="h-4 w-4 text-zinc-400" />
              Extension Autofill Sessions ({dossier.automationSessions.length})
            </h3>
            <div className="divide-y divide-zinc-800/80 text-xs max-h-80 overflow-y-auto">
              {dossier.automationSessions.length ? (
                dossier.automationSessions.map((s) => (
                  <div key={s.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-zinc-200">
                        {s.job ? `${s.job.title} · ${s.job.companyName}` : 'External ATS Form'}
                      </span>
                      <div className="flex gap-1.5 shrink-0">
                        <StatusPill tone="info">{s.platform}</StatusPill>
                        <StatusPill
                          tone={
                            s.sessionStatus === 'SUBMITTED' || s.sessionStatus === 'FILLED'
                              ? 'success'
                              : 'warning'
                          }
                        >
                          {s.sessionStatus}
                        </StatusPill>
                      </div>
                    </div>
                    <p className="text-zinc-500 tabular-nums">
                      {formatDateTime(s.startedAt)}
                      {s.executionLog && typeof s.executionLog === 'object'
                        ? ` · Filled ${String((s.executionLog as Record<string, unknown>).filledCount ?? '—')} fields`
                        : ''}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-zinc-500">No extension autofill sessions recorded.</p>
              )}
            </div>
          </Panel>

          <Panel className="p-5 space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-medium text-white">
              <Briefcase className="h-4 w-4 text-zinc-400" />
              Applications ({dossier.applications.length})
            </h3>
            <div className="divide-y divide-zinc-800/80 text-xs max-h-80 overflow-y-auto">
              {dossier.applications.length ? (
                dossier.applications.map((a) => (
                  <div key={a.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-zinc-200">
                        {a.job.title} · {a.job.companyName}
                      </span>
                      <StatusPill
                        tone={a.status === 'APPLIED' || a.status === 'OFFER' ? 'success' : 'neutral'}
                      >
                        {a.status}
                      </StatusPill>
                    </div>
                    <p className="text-zinc-500">
                      {a.sourcePlatform} · {a._count.answers} answers ·{' '}
                      {formatDateTime(a.submittedAt || a.createdAt)}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-zinc-500">No applications yet.</p>
              )}
            </div>
          </Panel>
        </div>
      )}

      {/* AI KEYS & LOGS */}
      {(sectionTab === 'all' || sectionTab === 'ai') && (
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-medium text-white">
              <KeyRound className="h-4 w-4 text-zinc-400" />
              AI Provider & Personal API Keys (BYOK)
            </h3>
            <div className="flex gap-2">
              <StatusPill tone="neutral">Provider: {dossier.settings?.aiProvider ?? 'auto'}</StatusPill>
              <StatusPill tone={dossier.aiKeySummary.hasAnyCustomKey ? 'success' : 'neutral'}>
                {dossier.aiKeySummary.hasAnyCustomKey ? 'Custom keys configured' : 'Platform default'}
              </StatusPill>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            {[
              { name: 'Gemini', has: dossier.aiKeySummary.hasGeminiKey, masked: dossier.aiKeySummary.geminiMasked, model: dossier.aiKeySummary.geminiModel },
              { name: 'Groq', has: dossier.aiKeySummary.hasGroqKey, masked: dossier.aiKeySummary.groqMasked, model: dossier.aiKeySummary.groqModel },
              { name: 'NVIDIA NIM', has: dossier.aiKeySummary.hasNvidiaKey, masked: dossier.aiKeySummary.nvidiaMasked, model: dossier.aiKeySummary.nvidiaModel },
              { name: 'OpenAI / Custom', has: dossier.aiKeySummary.hasOpenaiKey, masked: dossier.aiKeySummary.openaiMasked, model: dossier.aiKeySummary.openaiModel },
            ].map((k) => (
              <div
                key={k.name}
                className="rounded-md border border-zinc-800/80 bg-zinc-950/60 p-3 space-y-1"
              >
                <div className="flex justify-between font-medium text-zinc-200">
                  <span>{k.name}</span>
                  <StatusPill tone={k.has ? 'success' : 'neutral'}>
                    {k.has ? 'Connected' : 'Unset'}
                  </StatusPill>
                </div>
                <p className="font-mono text-zinc-400">{k.masked || '—'}</p>
                <p className="text-zinc-500">Model: {k.model || 'Default'}</p>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800 text-zinc-500">
                  <th className="pb-2 pr-4 font-medium">Timestamp</th>
                  <th className="pb-2 pr-4 font-medium">Task</th>
                  <th className="pb-2 pr-4 font-medium">Provider</th>
                  <th className="pb-2 font-medium">Model</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {dossier.aiGenerations.length ? (
                  dossier.aiGenerations.slice(0, 15).map((g) => (
                    <tr key={g.id}>
                      <td className="py-2 pr-4 tabular-nums text-zinc-400">
                        {formatDateTime(g.createdAt)}
                      </td>
                      <td className="py-2 pr-4 font-medium text-zinc-200">{g.taskType}</td>
                      <td className="py-2 pr-4">
                        <StatusPill tone="neutral">{g.provider}</StatusPill>
                      </td>
                      <td className="py-2 font-mono text-zinc-400">{g.model}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="py-3 text-zinc-500">
                      No AI generation logs yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* BILLING & NOTIFICATIONS */}
      {(sectionTab === 'all' || sectionTab === 'billing') && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel className="p-5 space-y-3">
            <h3 className="text-sm font-medium text-white">
              Subscriptions & Payments ({dossier.payments.length})
            </h3>
            <div className="divide-y divide-zinc-800/80 text-xs">
              {dossier.payments.length ? (
                dossier.payments.map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                    <div>
                      <p className="font-medium text-zinc-200">
                        {p.planCode} · {p.billingCycle.replace(/_/g, ' ')} ({p.gateway})
                      </p>
                      <p className="font-mono text-zinc-500">{p.gatewayOrderId}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold tabular-nums text-white">
                        ₹{formatInr(p.amountInr)}
                      </p>
                      <StatusPill tone={p.status === 'COMPLETED' ? 'success' : 'warning'}>
                        {p.status}
                      </StatusPill>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-zinc-500">No payments recorded.</p>
              )}
            </div>
          </Panel>

          <Panel className="p-5 space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-medium text-white">
              <Bell className="h-4 w-4 text-zinc-400" />
              Recent Notifications ({dossier.notifications.length})
            </h3>
            <div className="divide-y divide-zinc-800/80 text-xs max-h-72 overflow-y-auto">
              {dossier.notifications.length ? (
                dossier.notifications.map((n) => (
                  <div key={n.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex justify-between font-medium text-zinc-200">
                      <span>{n.title}</span>
                      <span className="tabular-nums text-zinc-500">{formatRelativeTime(n.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 text-zinc-400">{n.message}</p>
                  </div>
                ))
              ) : (
                <p className="text-zinc-500">No notifications.</p>
              )}
            </div>
          </Panel>
        </div>
      )}

      {/* GRANT PLAN MODAL */}
      {showGrantModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <Panel className="w-full max-w-md bg-zinc-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Grant Subscription or 3-Month Pass</h3>
              <button onClick={() => setShowGrantModal(false)} className="text-zinc-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">Account: {dossier.email}</p>
            <form onSubmit={submitGrant} className="space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block font-medium text-zinc-300">Plan Tier</label>
                <select
                  value={grantPlan}
                  onChange={(e) => setGrantPlan(e.target.value as PlanCode)}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-zinc-100 outline-none focus:border-zinc-500"
                >
                  <option value="STARTER">Starter (₹49/mo)</option>
                  <option value="PRO">Pro (₹1,999/mo)</option>
                  <option value="MAX">Max (₹2,999/mo)</option>
                  <option value="FREE">Free (Revoke Paid)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-zinc-300">Billing Cycle</label>
                <select
                  value={grantCycle}
                  onChange={(e) => setGrantCycle(e.target.value as BillingCycle)}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-zinc-100 outline-none focus:border-zinc-500"
                >
                  <option value="MONTHLY">Monthly (30 days)</option>
                  <option value="THREE_MONTH_PASS">3-Month Pass (90 days)</option>
                  <option value="YEARLY">Yearly (365 days)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-zinc-300">Custom Days (optional)</label>
                <input
                  type="number"
                  min={1}
                  max={1095}
                  value={grantDays}
                  onChange={(e) => setGrantDays(e.target.value)}
                  placeholder="Default for selected cycle"
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-zinc-100 outline-none focus:border-zinc-500"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-zinc-300">Note (optional)</label>
                <input
                  value={grantNotes}
                  onChange={(e) => setGrantNotes(e.target.value)}
                  placeholder="e.g. Placement cohort pass"
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-zinc-100 outline-none focus:border-zinc-500"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <ActionButton
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setShowGrantModal(false)}
                >
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" className="flex-1" disabled={busy}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {busy ? 'Applying...' : 'Apply Grant'}
                </ActionButton>
              </div>
            </form>
          </Panel>
        </div>
      )}
    </div>
  );
}
