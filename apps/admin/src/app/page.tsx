'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Chrome,
  Gift,
  Globe,
  Lock,
  Search,
  Shield,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { AuthTokensResponse, BillingCycle, PlanCode, UserSummary } from '@applypilot/shared-types';
import { ActivityLogPanel } from '@/components/activity-log-panel';
import { AdminShell, type AdminNavTab } from '@/components/admin-shell';
import { AdminAtsSyncPanel } from '@/components/ats-sync-panel';
import { PaymentAnalyticsPanel, UserAnalyticsPanel } from '@/components/analytics-panels';
import { AdminAuditLogPanel } from '@/components/audit-log-panel';
import { AdminCareerPagesPanel } from '@/components/career-pages-panel';
import { AdminCompaniesPanel } from '@/components/companies-panel';
import { AdminJobBoardPanel } from '@/components/job-board-panel';
import { AdminRecruitersPanel } from '@/components/recruiters-panel';
import {
  ActionButton,
  Panel,
  StatusPill,
  cn,
  formatDateTime,
  formatInr,
  formatRelativeTime,
} from '@/components/ui';
import { UserDetailPanel } from '@/components/user-detail-panel';
import {
  AdminApiError,
  adminFetch,
  clearAdminTokens,
  getAdminTokens,
  setAdminTokens,
} from '@/lib/admin-api';

interface GodViewOverview {
  users: {
    total: number;
    estimated?: boolean;
    active: number;
    suspended: number;
    googleUsers: number;
    localUsers: number;
    admins: number;
    activeExtension24h?: number;
    activeWeb24h?: number;
  };
  subscriptions: {
    activePaid: number;
    byPlan: Record<PlanCode, number>;
    byCycle: Record<BillingCycle, number>;
  };
  revenue: {
    totalCompletedInr: number;
    completedCount: number;
  };
  jobsAndApplications: {
    totalJobs: number;
    totalApplications: number;
    totalAutomationSessions: number;
    totalResumes: number;
    jobsBySource: Array<{ name: string; sourceType: string; count: number }>;
    applicationsByStatus: Array<{ status: string; count: number }>;
  };
  ai: {
    totalGenerations: number;
    byProvider: Array<{ provider: string; count: number }>;
  };
  recentUsers: Array<{
    id: string;
    email: string;
    role: 'USER' | 'ADMIN';
    authProvider: 'LOCAL' | 'GOOGLE';
    isActive: boolean;
    createdAt: string;
    lastLoginAt: string | null;
  }>;
  system: {
    database: 'up' | 'down';
    paymentGateway: string;
    googleAuthEnabled: boolean;
    redisCache?: boolean;
    serverTime: string;
  };
  cacheHit?: boolean;
  queryTimeMs?: number;
}

interface AdminUserRow {
  id: string;
  email: string;
  role: 'USER' | 'ADMIN';
  authProvider: 'LOCAL' | 'GOOGLE';
  displayName: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  lastWebSeenAt: string | null;
  lastExtensionSeenAt: string | null;
  lastClientSurface: string | null;
  surfaceSummary?: {
    activeWebNow: boolean;
    activeExtensionNow: boolean;
    usesExtension: boolean;
    usesWeb: boolean;
  };
  createdAt: string;
  activeSubscription: {
    id: string;
    planCode: PlanCode;
    billingCycle: BillingCycle;
    endsAt: string;
  } | null;
  aiProvider: string;
  hasPersonalAiKey: boolean;
  counts: {
    applications: number;
    automationSessions: number;
    aiGenerations: number;
    resumes: number;
  };
}

interface UsersPageResponse {
  items: AdminUserRow[];
  nextCursor: string | null;
  hasMore: boolean;
  totalEstimated: number;
  estimated: boolean;
  queryTimeMs: number;
}

interface AdminPaymentRow {
  id: string;
  gateway: string;
  planCode: PlanCode;
  billingCycle: BillingCycle;
  amountInr: number;
  status: string;
  gatewayOrderId: string | null;
  gatewayPaymentId: string | null;
  createdAt: string;
  user: { email: string; role: string };
}

interface PaymentsPageResponse {
  items: AdminPaymentRow[];
  nextCursor: string | null;
  hasMore: boolean;
  queryTimeMs: number;
}

export default function AdminAppPage() {
  const [adminUser, setAdminUser] = useState<UserSummary | null>(null);
  const [booting, setBooting] = useState(true);

  const checkSession = useCallback(async () => {
    const { accessToken } = getAdminTokens();
    if (!accessToken) {
      setAdminUser(null);
      setBooting(false);
      return;
    }
    try {
      const me = await adminFetch<UserSummary>('/auth/me');
      if (me.role !== 'ADMIN') {
        clearAdminTokens();
        setAdminUser(null);
      } else {
        setAdminUser(me);
      }
    } catch {
      clearAdminTokens();
      setAdminUser(null);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  async function handleLogout() {
    const { refreshToken } = getAdminTokens();
    await adminFetch('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
    clearAdminTokens();
    setAdminUser(null);
  }

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090b]">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-400 border-t-transparent" />
      </div>
    );
  }

  if (!adminUser) {
    return (
      <StandaloneAdminLogin
        onSuccess={(auth) => {
          setAdminTokens(auth.accessToken, auth.refreshToken);
          setAdminUser(auth.user);
        }}
      />
    );
  }

  return <AdminWorkspace adminUser={adminUser} onLogout={() => void handleLogout()} />;
}

function StandaloneAdminLogin({ onSuccess }: { onSuccess: (auth: AuthTokensResponse) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await adminFetch<AuthTokensResponse>('/auth/admin/login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ email, password }),
      });
      onSuccess(res);
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#09090b] p-4">
      <Panel className="w-full max-w-sm bg-zinc-900/90 p-7 space-y-6 shadow-2xl">
        <div className="space-y-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-100 text-zinc-950">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-white">ApplyPilot Admin</h1>
            <p className="text-xs text-zinc-400">Sign in with an administrator account</p>
          </div>
        </div>

        <form onSubmit={submitLogin} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@applypilot.local"
              className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-zinc-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">Password</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-zinc-500"
            />
          </div>

          {error && (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <ActionButton type="submit" variant="primary" disabled={busy} className="w-full h-9">
            {busy ? 'Signing in...' : 'Sign In'}
          </ActionButton>
        </form>

        <div className="flex items-center gap-2 border-t border-zinc-800/80 pt-4 text-[11px] text-zinc-500">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>Password authentication only. Isolated on port 3001.</span>
        </div>
      </Panel>
    </div>
  );
}

function AdminWorkspace({
  adminUser,
  onLogout,
}: {
  adminUser: UserSummary;
  onLogout: () => void;
}) {
  const [tab, setTab] = useState<AdminNavTab>('overview');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [recruiterToOpen, setRecruiterToOpen] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [overview, setOverview] = useState<GodViewOverview | null>(null);

  // Keyset paginated Users state
  const [usersPage, setUsersPage] = useState<UsersPageResponse | null>(null);
  const [userCursorStack, setUserCursorStack] = useState<Array<string | null>>([null]);
  const [userQueryInput, setUserQueryInput] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'USER' | 'ADMIN'>('ALL');
  const [surfaceFilter, setSurfaceFilter] = useState<'ALL' | 'EXTENSION' | 'WEB' | 'ONLINE'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');
  const [planFilter, setPlanFilter] = useState<'ALL' | 'FREE' | 'STARTER' | 'PRO' | 'MAX'>('ALL');

  // Keyset paginated Payments state
  const [paymentsPage, setPaymentsPage] = useState<PaymentsPageResponse | null>(null);
  const [payCursorStack, setPayCursorStack] = useState<Array<string | null>>([null]);
  const [payQueryInput, setPayQueryInput] = useState('');
  const [payQuery, setPayQuery] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState<'ALL' | 'COMPLETED' | 'PENDING' | 'FAILED'>('ALL');

  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const [grantTarget, setGrantTarget] = useState<AdminUserRow | null>(null);
  const [grantPlan, setGrantPlan] = useState<PlanCode>('PRO');
  const [grantCycle, setGrantCycle] = useState<BillingCycle>('THREE_MONTH_PASS');
  const [grantDays, setGrantDays] = useState('');
  const [grantNotes, setGrantNotes] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const [smtpStatus, setSmtpStatus] = useState<{
    configured: boolean;
    driver: string;
    host: string | null;
    port: number | null;
    secure: boolean;
    userMasked: string | null;
    from: string;
  } | null>(null);
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [smtpBusy, setSmtpBusy] = useState(false);

  const currentUserCursor = userCursorStack[userCursorStack.length - 1] ?? null;
  const currentPayCursor = payCursorStack[payCursorStack.length - 1] ?? null;

  const loadOverview = useCallback(async (force = false) => {
    const [ov, smtp] = await Promise.all([
      adminFetch<GodViewOverview>(`/admin/god-view${force ? '?force=1' : ''}`),
      adminFetch<NonNullable<typeof smtpStatus>>('/admin/smtp/status').catch(() => null),
    ]);
    setOverview(ov);
    if (smtp) setSmtpStatus(smtp);
  }, []);

  const loadUsers = useCallback(async () => {
    const qs = new URLSearchParams();
    qs.set('limit', '25');
    if (userQuery) qs.set('q', userQuery);
    if (roleFilter !== 'ALL') qs.set('role', roleFilter);
    if (surfaceFilter !== 'ALL') qs.set('surface', surfaceFilter);
    if (statusFilter !== 'ALL') qs.set('status', statusFilter);
    if (planFilter !== 'ALL') qs.set('plan', planFilter);
    if (currentUserCursor) qs.set('cursor', currentUserCursor);

    const res = await adminFetch<UsersPageResponse>(`/admin/users?${qs.toString()}`);
    setUsersPage(res);
  }, [currentUserCursor, planFilter, roleFilter, statusFilter, surfaceFilter, userQuery]);

  const loadPayments = useCallback(async () => {
    const qs = new URLSearchParams();
    qs.set('limit', '25');
    if (payQuery) qs.set('q', payQuery);
    if (payStatusFilter !== 'ALL') qs.set('status', payStatusFilter);
    if (currentPayCursor) qs.set('cursor', currentPayCursor);

    const res = await adminFetch<PaymentsPageResponse>(`/admin/payments?${qs.toString()}`);
    setPaymentsPage(res);
  }, [currentPayCursor, payQuery, payStatusFilter]);

  const refreshCurrent = useCallback(
    async (forceOverview = false) => {
      setLoading(true);
      try {
        await Promise.all([loadOverview(forceOverview), loadUsers(), loadPayments()]);
      } catch (err) {
        setNotice({
          tone: 'danger',
          text: err instanceof Error ? err.message : 'Failed to load admin telemetry.',
        });
      } finally {
        setLoading(false);
      }
    },
    [loadOverview, loadPayments, loadUsers],
  );

  useEffect(() => {
    void refreshCurrent(false);
  }, [refreshCurrent]);

  // Reset user cursor when filters change
  useEffect(() => {
    setUserCursorStack([null]);
  }, [userQuery, roleFilter, surfaceFilter, statusFilter, planFilter]);

  // Reset payment cursor when filters change
  useEffect(() => {
    setPayCursorStack([null]);
  }, [payQuery, payStatusFilter]);

  function openUserInWorkspace(userId: string) {
    setSelectedUserId(userId);
    setTab('users');
  }

  function handleSelectTab(nextTab: AdminNavTab) {
    setSelectedUserId(null);
    setTab(nextTab);
  }

  async function toggleUserActive(u: AdminUserRow) {
    setActionBusy(true);
    setNotice(null);
    try {
      await adminFetch(`/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      setNotice({
        tone: 'success',
        text: `${u.email} ${u.isActive ? 'suspended' : 'reactivated'}.`,
      });
      await refreshCurrent(true);
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update status.',
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function submitGrantPlan(e: React.FormEvent) {
    e.preventDefault();
    if (!grantTarget) return;
    setActionBusy(true);
    setNotice(null);
    try {
      const parsedDays = grantDays.trim() ? Number(grantDays.trim()) : undefined;
      await adminFetch(`/admin/users/${grantTarget.id}/grant-plan`, {
        method: 'POST',
        body: JSON.stringify({
          planCode: grantPlan,
          billingCycle: grantCycle,
          ...(parsedDays && !Number.isNaN(parsedDays) ? { durationDays: parsedDays } : {}),
          ...(grantNotes.trim() ? { notes: grantNotes.trim() } : {}),
        }),
      });
      setNotice({
        tone: 'success',
        text: `Granted ${grantPlan} (${grantCycle.replace(/_/g, ' ').toLowerCase()}) to ${grantTarget.email}.`,
      });
      setGrantTarget(null);
      setGrantDays('');
      setGrantNotes('');
      await refreshCurrent(true);
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to grant plan.',
      });
    } finally {
      setActionBusy(false);
    }
  }

  const headerMeta: Record<AdminNavTab, { title: string; subtitle: string }> = {
    overview: {
      title: 'Overview',
      subtitle: 'Redis-cached telemetry, 24h Web & Extension usage, and platform health',
    },
    users: {
      title: selectedUserId ? 'User Details' : 'Users Directory',
      subtitle: selectedUserId
        ? 'Account dossier, Web vs Extension surface telemetry, and controls'
        : 'Keyset cursor pagination + trigram search built for 10L+ users',
    },
    'user-analytics': {
      title: 'User Analytics',
      subtitle: 'Sign-ups, active users, plans and the activation funnel',
    },
    recruiters: {
      title: 'Recruiters & Applications',
      subtitle: 'Manage recruiter accounts and jobs; applications open per recruiter, one candidate at a time',
    },
    companies: {
      title: 'Companies',
      subtitle: 'Every hiring company with its jobs, recruiters and applications; hide jobs or suspend recruiters',
    },
    jobs: {
      title: 'Job Board Directory',
      subtitle: 'Multi-page job management: inspect, edit, pause, or delete active and expired listings',
    },
    sync: {
      title: 'Multi-ATS Job Sync',
      subtitle: 'Linkless filter-based bulk sync (Greenhouse, Lever, Ashby, etc.) + single board/URL sync · Internshala excluded',
    },
    'career-pages': {
      title: 'Saved Career Pages',
      subtitle: 'Test, add (one-by-one or bulk), and sync company career pages with intern & date filters · zero duplicates',
    },
    payments: {
      title: 'Payments & Plans',
      subtitle: 'Cursor-paginated INR revenue ledger and manual grants',
    },
    'payment-analytics': {
      title: 'Payment Analytics',
      subtitle: 'Revenue, success rate, subscriptions and failures',
    },
    activity: {
      title: 'Activity Log',
      subtitle: 'Unified chronological stream across Extension autofills, Web apps, AI calls & Payments',
    },
  };

  const users = usersPage?.items ?? [];
  const payments = paymentsPage?.items ?? [];

  return (
    <AdminShell
      adminUser={adminUser}
      activeTab={tab}
      onSelectTab={handleSelectTab}
      title={headerMeta[tab].title}
      subtitle={headerMeta[tab].subtitle}
      onRefresh={() => {
        void refreshCurrent(true);
        setRefreshTick((n) => n + 1);
      }}
      refreshing={loading}
      onLogout={onLogout}
      userCount={overview?.users.total}
      jobCount={overview?.jobsAndApplications.totalJobs}
      paymentCount={overview?.revenue.completedCount}
    >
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

      {/* TAB: OVERVIEW */}
      {tab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-zinc-400">
            <StatusPill tone={overview.system.database === 'up' ? 'success' : 'danger'} dot>
              PostgreSQL {overview.system.database === 'up' ? 'Healthy' : 'Down'}
            </StatusPill>
            <StatusPill tone={overview.system.paymentGateway === 'RAZORPAY' ? 'info' : 'warning'}>
              Gateway: {overview.system.paymentGateway}
            </StatusPill>
            <StatusPill tone={overview.system.googleAuthEnabled ? 'success' : 'neutral'}>
              Google OAuth: {overview.system.googleAuthEnabled ? 'Enabled' : 'Unconfigured'}
            </StatusPill>
            {overview.queryTimeMs !== undefined ? (
              <StatusPill tone="neutral">
                {overview.cacheHit ? 'Redis Hit' : 'DB Query'} · {overview.queryTimeMs} ms
              </StatusPill>
            ) : null}
            <span className="ml-auto tabular-nums text-zinc-500">
              Updated {formatDateTime(overview.system.serverTime)}
            </span>
          </div>

          <Panel className="grid divide-y divide-zinc-800/80 sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
            <div className="p-5 space-y-1">
              <p className="text-xs font-medium text-zinc-400">Total Users</p>
              <p className="text-2xl font-semibold tabular-nums text-white">
                {overview.users.estimated ? '~' : ''}
                {formatInr(overview.users.total)}
              </p>
              <p className="text-xs text-zinc-500">
                24h Ext: {overview.users.activeExtension24h ?? 0} · 24h Web:{' '}
                {overview.users.activeWeb24h ?? 0} · {overview.users.googleUsers} Google
              </p>
            </div>
            <div className="p-5 space-y-1">
              <p className="text-xs font-medium text-zinc-400">Total Revenue</p>
              <p className="text-2xl font-semibold tabular-nums text-white">
                ₹{formatInr(overview.revenue.totalCompletedInr)}
              </p>
              <p className="text-xs text-zinc-500">
                {formatInr(overview.revenue.completedCount)} payments · {overview.subscriptions.activePaid}{' '}
                active paid
              </p>
            </div>
            <div className="p-5 space-y-1">
              <p className="text-xs font-medium text-zinc-400">Applications & Autofills</p>
              <p className="text-2xl font-semibold tabular-nums text-white">
                {formatInr(overview.jobsAndApplications.totalApplications)}
              </p>
              <p className="text-xs text-zinc-500">
                {formatInr(overview.jobsAndApplications.totalAutomationSessions)} extension runs ·{' '}
                {formatInr(overview.jobsAndApplications.totalJobs)} jobs
              </p>
            </div>
            <div className="p-5 space-y-1">
              <p className="text-xs font-medium text-zinc-400">AI Generations</p>
              <p className="text-2xl font-semibold tabular-nums text-white">
                {formatInr(overview.ai.totalGenerations)}
              </p>
              <p className="text-xs text-zinc-500 truncate">
                {overview.ai.byProvider.map((p) => `${p.provider}: ${p.count}`).join(' · ') ||
                  'None recorded'}
              </p>
            </div>
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-white">Active Subscriptions</h2>
                <div className="flex gap-2 text-[11px] text-zinc-400">
                  <span>Monthly: {overview.subscriptions.byCycle.MONTHLY ?? 0}</span>
                  <span>·</span>
                  <span>Yearly: {overview.subscriptions.byCycle.YEARLY ?? 0}</span>
                  <span>·</span>
                  <span>3-Mo Pass: {overview.subscriptions.byCycle.THREE_MONTH_PASS ?? 0}</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(['STARTER', 'PRO', 'MAX', 'FREE'] as const).map((code) => (
                  <div
                    key={code}
                    className="rounded-md border border-zinc-800/80 bg-zinc-950/60 px-3 py-2.5"
                  >
                    <p className="text-[11px] text-zinc-500">{code}</p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums text-white">
                      {overview.subscriptions.byPlan[code] ?? 0}
                    </p>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-white">Latest Signups</h2>
                <button
                  type="button"
                  onClick={() => handleSelectTab('users')}
                  className="text-xs text-zinc-400 hover:text-white"
                >
                  Browse directory →
                </button>
              </div>
              <div className="divide-y divide-zinc-800/80 text-xs">
                {overview.recentUsers.slice(0, 5).map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => openUserInWorkspace(u.id)}
                    className="flex w-full items-center justify-between py-2.5 text-left transition hover:bg-zinc-900/50 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-zinc-200">{u.email}</p>
                      <p className="text-zinc-500">Joined {formatRelativeTime(u.createdAt)}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StatusPill tone={u.authProvider === 'GOOGLE' ? 'info' : 'neutral'}>
                        {u.authProvider === 'GOOGLE' ? 'Google' : 'Email'}
                      </StatusPill>
                      <StatusPill tone={u.role === 'ADMIN' ? 'warning' : 'neutral'}>
                        {u.role}
                      </StatusPill>
                      <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
                    </div>
                  </button>
                ))}
              </div>
            </Panel>
          </div>

          {smtpStatus && (
            <Panel className="p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-medium text-white">Email & SMTP Delivery</h2>
                  <p className="text-xs text-zinc-400">
                    Used for Recruiter 6-digit OTP verification and password resets. Configure{' '}
                    <code className="text-zinc-300">SMTP_HOST</code>,{' '}
                    <code className="text-zinc-300">SMTP_PORT</code>,{' '}
                    <code className="text-zinc-300">SMTP_USER</code>, and{' '}
                    <code className="text-zinc-300">SMTP_PASS</code> in <code className="text-zinc-300">.env</code>.
                  </p>
                </div>
                <StatusPill tone={smtpStatus.configured ? 'success' : 'warning'} dot>
                  {smtpStatus.driver}
                  {smtpStatus.host ? ` · ${smtpStatus.host}:${smtpStatus.port}` : ''}
                </StatusPill>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSmtpBusy(true);
                  setNotice(null);
                  try {
                    const res = await adminFetch<{ ok: boolean; to: string; driver: string; details: string }>(
                      '/admin/smtp/test',
                      {
                        method: 'POST',
                        body: JSON.stringify({ to: smtpTestEmail.trim() }),
                      },
                    );
                    setNotice({
                      tone: 'success',
                      text: `Test email sent to ${res.to} via ${res.driver} (${res.details}).`,
                    });
                  } catch (err) {
                    setNotice({
                      tone: 'danger',
                      text: err instanceof Error ? err.message : 'SMTP test failed.',
                    });
                  } finally {
                    setSmtpBusy(false);
                  }
                }}
                className="flex flex-col gap-2 sm:flex-row sm:items-center"
              >
                <input
                  type="email"
                  required
                  value={smtpTestEmail}
                  onChange={(e) => setSmtpTestEmail(e.target.value)}
                  placeholder="Enter recipient email to test SMTP..."
                  className="h-9 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
                />
                <ActionButton type="submit" variant="secondary" size="md" disabled={smtpBusy}>
                  {smtpBusy ? 'Testing SMTP...' : 'Verify & Send Test Email'}
                </ActionButton>
              </form>
            </Panel>
          )}
        </div>
      )}

      {/* TAB: USERS (In-place User Detail OR Keyset-Paginated Directory) */}
      {tab === 'users' && selectedUserId && (
        <UserDetailPanel
          userId={selectedUserId}
          currentAdminId={adminUser.id}
          onBack={() => setSelectedUserId(null)}
          onUpdated={() => void refreshCurrent(true)}
          refreshSignal={refreshTick}
        />
      )}

      {tab === 'users' && !selectedUserId && (
        <Panel className="overflow-hidden">
          <div className="space-y-3 border-b border-zinc-800/80 p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setUserQuery(userQueryInput.trim());
                }}
                className="flex flex-1 gap-2 max-w-md"
              >
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                  <input
                    value={userQueryInput}
                    onChange={(e) => setUserQueryInput(e.target.value)}
                    placeholder="Trigram search by email or display name..."
                    className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
                  />
                </div>
                <ActionButton type="submit" variant="secondary" size="md">
                  Search
                </ActionButton>
                {userQuery ? (
                  <ActionButton
                    type="button"
                    variant="ghost"
                    size="md"
                    onClick={() => {
                      setUserQueryInput('');
                      setUserQuery('');
                    }}
                  >
                    Clear
                  </ActionButton>
                ) : null}
              </form>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={surfaceFilter}
                  onChange={(e) => setSurfaceFilter(e.target.value as typeof surfaceFilter)}
                  className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
                >
                  <option value="ALL">Surface: All</option>
                  <option value="ONLINE">Online Now (5m)</option>
                  <option value="EXTENSION">Used Extension</option>
                  <option value="WEB">Used Web App</option>
                </select>

                <select
                  value={planFilter}
                  onChange={(e) => setPlanFilter(e.target.value as typeof planFilter)}
                  className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
                >
                  <option value="ALL">Plan: All</option>
                  <option value="STARTER">Starter</option>
                  <option value="PRO">Pro</option>
                  <option value="MAX">Max</option>
                  <option value="FREE">Free</option>
                </select>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                  className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
                >
                  <option value="ALL">Status: All</option>
                  <option value="ACTIVE">Active</option>
                  <option value="SUSPENDED">Suspended</option>
                </select>

                <div className="flex items-center gap-0.5 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                  {(['ALL', 'USER', 'ADMIN'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRoleFilter(r)}
                      className={cn(
                        'rounded px-2 py-1 text-[11px] font-medium transition',
                        roleFilter === r
                          ? 'bg-zinc-800 text-white'
                          : 'text-zinc-400 hover:text-zinc-200',
                      )}
                    >
                      {r === 'ALL' ? 'All Roles' : r}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {usersPage ? (
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span>
                  Page {userCursorStack.length} · Showing {users.length} users (of{' '}
                  {usersPage.estimated ? '~' : ''}
                  {formatInr(usersPage.totalEstimated)} total)
                </span>
                <span className="tabular-nums">Keyset query: {usersPage.queryTimeMs} ms</span>
              </div>
            ) : null}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800/80 bg-zinc-950/40 text-zinc-400">
                  <th className="py-2.5 pl-4 pr-3 font-medium">User</th>
                  <th className="py-2.5 pr-3 font-medium">Role / Auth</th>
                  <th className="py-2.5 pr-3 font-medium">Client Surface</th>
                  <th className="py-2.5 pr-3 font-medium">Plan</th>
                  <th className="py-2.5 pr-3 font-medium">Activity</th>
                  <th className="py-2.5 pr-3 font-medium">Status</th>
                  <th className="py-2.5 pr-4 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {users.map((u) => {
                  const isSelf = u.id === adminUser.id;
                  return (
                    <tr key={u.id} className="transition hover:bg-zinc-800/30">
                      <td className="py-3 pl-4 pr-3">
                        <button
                          type="button"
                          onClick={() => openUserInWorkspace(u.id)}
                          className="text-left group"
                        >
                          <div className="font-medium text-zinc-100 group-hover:underline">
                            {u.email}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {u.displayName || 'No name'} · Joined {formatRelativeTime(u.createdAt)}
                          </div>
                        </button>
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-1.5">
                          <StatusPill tone={u.role === 'ADMIN' ? 'warning' : 'neutral'}>
                            {u.role}
                          </StatusPill>
                          <StatusPill tone={u.authProvider === 'GOOGLE' ? 'info' : 'neutral'}>
                            {u.authProvider === 'GOOGLE' ? 'Google' : 'Email'}
                          </StatusPill>
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {u.surfaceSummary?.usesExtension ? (
                            <StatusPill
                              tone={u.surfaceSummary.activeExtensionNow ? 'success' : 'info'}
                              dot={u.surfaceSummary.activeExtensionNow}
                            >
                              <Chrome className="h-3 w-3" />
                              Ext ({u.counts.automationSessions})
                            </StatusPill>
                          ) : null}
                          {u.surfaceSummary?.usesWeb ? (
                            <StatusPill
                              tone={u.surfaceSummary.activeWebNow ? 'success' : 'neutral'}
                              dot={u.surfaceSummary.activeWebNow}
                            >
                              <Globe className="h-3 w-3" />
                              Web
                            </StatusPill>
                          ) : null}
                          {!u.surfaceSummary?.usesWeb && !u.surfaceSummary?.usesExtension ? (
                            <span className="text-zinc-500">None</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        {u.activeSubscription ? (
                          <div>
                            <StatusPill tone="success">{u.activeSubscription.planCode}</StatusPill>
                            <p className="mt-0.5 text-[11px] text-zinc-500">
                              {u.activeSubscription.billingCycle.replace(/_/g, ' ').toLowerCase()}
                            </p>
                          </div>
                        ) : (
                          <StatusPill tone="neutral">Free</StatusPill>
                        )}
                      </td>
                      <td className="py-3 pr-3 tabular-nums text-zinc-400">
                        {u.counts.applications} apps · {u.counts.aiGenerations} AI · {u.counts.resumes}{' '}
                        CV
                      </td>
                      <td className="py-3 pr-3">
                        <StatusPill tone={u.isActive ? 'success' : 'danger'} dot>
                          {u.isActive ? 'Active' : 'Suspended'}
                        </StatusPill>
                      </td>
                      <td className="py-3 pr-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <ActionButton
                            variant="secondary"
                            size="sm"
                            onClick={() => openUserInWorkspace(u.id)}
                          >
                            Inspect
                            <ChevronRight className="h-3.5 w-3.5" />
                          </ActionButton>
                          <ActionButton
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setGrantTarget(u);
                              setGrantPlan('PRO');
                              setGrantCycle('THREE_MONTH_PASS');
                            }}
                          >
                            <Gift className="h-3.5 w-3.5" />
                          </ActionButton>
                          {!isSelf && (
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              disabled={actionBusy}
                              onClick={() => void toggleUserActive(u)}
                              title={u.isActive ? 'Suspend user' : 'Activate user'}
                            >
                              <ShieldAlert
                                className={cn(
                                  'h-3.5 w-3.5',
                                  u.isActive ? 'text-zinc-400' : 'text-emerald-400',
                                )}
                              />
                            </ActionButton>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-zinc-500">
                      No users match your filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-zinc-800/80 px-4 py-3 text-xs">
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={userCursorStack.length <= 1}
              onClick={() => setUserCursorStack((prev) => prev.slice(0, -1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </ActionButton>
            <span className="tabular-nums text-zinc-500">Page {userCursorStack.length}</span>
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={!usersPage?.hasMore || !usersPage?.nextCursor}
              onClick={() => {
                if (usersPage?.nextCursor) {
                  setUserCursorStack((prev) => [...prev, usersPage.nextCursor]);
                }
              }}
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </ActionButton>
          </div>
        </Panel>
      )}

      {/* TAB: PAYMENTS */}
      {tab === 'payments' && (
        <Panel className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-zinc-800/80 p-4 sm:flex-row sm:items-center sm:justify-between">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPayQuery(payQueryInput.trim());
              }}
              className="flex flex-1 gap-2 max-w-md"
            >
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  value={payQueryInput}
                  onChange={(e) => setPayQueryInput(e.target.value)}
                  placeholder="Search user email or Order ID..."
                  className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
                />
              </div>
              <ActionButton type="submit" variant="secondary" size="md">
                Search
              </ActionButton>
            </form>

            <div className="flex items-center gap-2 text-xs">
              <select
                value={payStatusFilter}
                onChange={(e) => setPayStatusFilter(e.target.value as typeof payStatusFilter)}
                className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
              >
                <option value="ALL">Status: All</option>
                <option value="COMPLETED">Completed</option>
                <option value="PENDING">Pending</option>
                <option value="FAILED">Failed</option>
              </select>
              {paymentsPage ? (
                <span className="tabular-nums text-[11px] text-zinc-500">
                  {paymentsPage.queryTimeMs} ms
                </span>
              ) : null}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800/80 bg-zinc-950/40 text-zinc-400">
                  <th className="py-2.5 pl-4 pr-3 font-medium">Date</th>
                  <th className="py-2.5 pr-3 font-medium">User</th>
                  <th className="py-2.5 pr-3 font-medium">Plan / Cycle</th>
                  <th className="py-2.5 pr-3 font-medium">Gateway</th>
                  <th className="py-2.5 pr-3 font-medium">Amount</th>
                  <th className="py-2.5 pr-3 font-medium">Status</th>
                  <th className="py-2.5 pr-4 font-medium">Reference ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {payments.length ? (
                  payments.map((p) => (
                    <tr key={p.id} className="hover:bg-zinc-800/30">
                      <td className="py-2.5 pl-4 pr-3 tabular-nums text-zinc-400">
                        {formatDateTime(p.createdAt)}
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-zinc-200">{p.user.email}</td>
                      <td className="py-2.5 pr-3 text-zinc-300">
                        {p.planCode} · {p.billingCycle.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-400">{p.gateway}</td>
                      <td className="py-2.5 pr-3 font-semibold tabular-nums text-white">
                        ₹{formatInr(p.amountInr)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusPill
                          tone={
                            p.status === 'COMPLETED'
                              ? 'success'
                              : p.status === 'FAILED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {p.status}
                        </StatusPill>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-zinc-500">
                        {p.gatewayOrderId || '—'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-zinc-500">
                      No transactions recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-zinc-800/80 px-4 py-3 text-xs">
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={payCursorStack.length <= 1}
              onClick={() => setPayCursorStack((prev) => prev.slice(0, -1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </ActionButton>
            <span className="tabular-nums text-zinc-500">Page {payCursorStack.length}</span>
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={!paymentsPage?.hasMore || !paymentsPage?.nextCursor}
              onClick={() => {
                if (paymentsPage?.nextCursor) {
                  setPayCursorStack((prev) => [...prev, paymentsPage.nextCursor]);
                }
              }}
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </ActionButton>
          </div>
        </Panel>
      )}

      {/* TAB: ACTIVITY LOG */}
      {tab === 'activity' && (
        <>
          <ActivityLogPanel
            onSelectUser={(uid) => openUserInWorkspace(uid)}
            refreshSignal={refreshTick}
          />
          <AdminAuditLogPanel refreshSignal={refreshTick} />
        </>
      )}

      {/* TAB: USER / PAYMENT ANALYTICS */}
      {tab === 'user-analytics' && <UserAnalyticsPanel refreshSignal={refreshTick} />}
      {tab === 'payment-analytics' && <PaymentAnalyticsPanel refreshSignal={refreshTick} />}

      {/* TAB: COMPANIES */}
      {tab === 'companies' && (
        <AdminCompaniesPanel
          refreshSignal={refreshTick}
          onOpenRecruiter={(id) => {
            setRecruiterToOpen(id);
            handleSelectTab('recruiters');
          }}
        />
      )}

      {/* TAB: RECRUITERS & APPLICATIONS */}
      {tab === 'recruiters' && (
        <AdminRecruitersPanel
          refreshSignal={refreshTick}
          openRecruiterId={recruiterToOpen}
          onSelectUser={(uid) => openUserInWorkspace(uid)}
        />
      )}

      {/* TAB: JOB BOARD */}
      {tab === 'jobs' && <AdminJobBoardPanel refreshSignal={refreshTick} />}

      {/* TAB: ATS SYNC */}
      {tab === 'sync' && (
        <AdminAtsSyncPanel
          onSynced={() => {
            setRefreshTick((n) => n + 1);
            void refreshCurrent(true);
          }}
        />
      )}

      {/* TAB: SAVED CAREER PAGES */}
      {tab === 'career-pages' && (
        <AdminCareerPagesPanel
          onSynced={() => {
            setRefreshTick((n) => n + 1);
            void refreshCurrent(true);
          }}
        />
      )}

      {/* GRANT PLAN MODAL */}
      {grantTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <Panel className="w-full max-w-md bg-zinc-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Grant Subscription or 3-Month Pass</h3>
              <button onClick={() => setGrantTarget(null)} className="text-zinc-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">Account: {grantTarget.email}</p>
            <form onSubmit={submitGrantPlan} className="space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block font-medium text-zinc-300">Plan Tier</label>
                <select
                  value={grantPlan}
                  onChange={(e) => setGrantPlan(e.target.value as PlanCode)}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-zinc-100"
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
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-zinc-100"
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
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-zinc-300">Note (optional)</label>
                <input
                  value={grantNotes}
                  onChange={(e) => setGrantNotes(e.target.value)}
                  placeholder="e.g. Placement batch access"
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-zinc-100"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <ActionButton
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setGrantTarget(null)}
                >
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" className="flex-1" disabled={actionBusy}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {actionBusy ? 'Applying...' : 'Apply Grant'}
                </ActionButton>
              </div>
            </form>
          </Panel>
        </div>
      )}
    </AdminShell>
  );
}
