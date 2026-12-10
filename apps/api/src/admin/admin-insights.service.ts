import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';

const DAY_MS = 86_400_000;

export interface AuditActor {
  userId: string;
  email: string;
}

/** Window of `days` full UTC days ending today. */
function window(daysRaw?: string | number) {
  const n = Number(daysRaw);
  const days = Number.isFinite(n) && n > 0 ? Math.min(Math.max(Math.floor(n), 7), 180) : 30;
  const now = new Date();
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const since = new Date(todayStart - (days - 1) * DAY_MS);
  return { days, since, now };
}

type SeriesRow = { d: string; [key: string]: string | number };
type SeriesPoint = { date: string; [key: string]: string | number };

/** One point per day in the window (missing days are zero), so charts never skip a day. */
function fillSeries(rows: SeriesRow[], since: Date, days: number, keys: string[]): SeriesPoint[] {
  const byDay = new Map(rows.map((r) => [r.d, r]));
  const out: SeriesPoint[] = [];
  for (let i = 0; i < days; i += 1) {
    const date = new Date(since.getTime() + i * DAY_MS).toISOString().slice(0, 10);
    const row = byDay.get(date);
    const point: SeriesPoint = { date };
    for (const k of keys) point[k] = Number(row?.[k] ?? 0);
    out.push(point);
  }
  return out;
}

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const monthsOf = (cycle: string) => (cycle === 'YEARLY' ? 12 : cycle === 'THREE_MONTH_PASS' ? 3 : 1);

/** Writes the admin audit trail. Never throws: a logging failure must not block the admin action itself. */
@Injectable()
export class AdminAuditService {
  private readonly logger = new Logger(AdminAuditService.name);
  constructor(private readonly prisma: PrismaService) {}

  async log(
    admin: AuditActor,
    action: string,
    target?: { type?: string; id?: string },
    metadata?: Record<string, unknown>,
    ip?: string,
  ) {
    try {
      await this.prisma.adminAuditLog.create({
        data: {
          adminId: admin.userId,
          adminEmail: admin.email,
          action,
          targetType: target?.type,
          targetId: target?.id,
          metadata: (metadata ?? undefined) as Prisma.InputJsonValue | undefined,
          ip: ip?.slice(0, 64),
        },
      });
    } catch (err) {
      this.logger.warn(`Audit log write failed for ${action}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async list(params: { before?: string; limit?: string | number; action?: string; q?: string }) {
    const n = Number(params.limit);
    const limit = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 100) : 30;
    const where: Prisma.AdminAuditLogWhereInput = {};
    if (params.before && !Number.isNaN(Date.parse(params.before))) where.createdAt = { lt: new Date(params.before) };
    if (params.action) where.action = params.action.slice(0, 80);
    if (params.q?.trim()) {
      where.OR = [
        { adminEmail: { contains: params.q.trim().slice(0, 120), mode: 'insensitive' } },
        { targetId: { contains: params.q.trim().slice(0, 120), mode: 'insensitive' } },
      ];
    }
    const rows = await this.prisma.adminAuditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit + 1 });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return { items, hasMore, nextBefore: hasMore ? items[items.length - 1].createdAt.toISOString() : null };
  }
}

@Injectable()
export class AdminInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AdminAuditService,
  ) {}

  /* --------------------------------------------------------- user analytics */

  async analyticsUsers(daysRaw?: string | number) {
    const { days, since, now } = window(daysRaw);
    const [
      total,
      suspended,
      byRole,
      byProvider,
      newInWindow,
      activeInWindow,
      webActive,
      extActive,
      signups,
      logins,
      appsSeries,
      activePlans,
      withProfile,
      withResume,
      withApplication,
      applicationsInWindow,
      aiInWindow,
      resumesInWindow,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { isActive: false } }),
      this.prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
      this.prisma.user.groupBy({ by: ['authProvider'], _count: { _all: true } }),
      this.prisma.user.count({ where: { createdAt: { gte: since } } }),
      this.prisma.user.count({ where: { lastLoginAt: { gte: since } } }),
      this.prisma.user.count({ where: { lastWebSeenAt: { gte: since } } }),
      this.prisma.user.count({ where: { lastExtensionSeenAt: { gte: since } } }),
      this.prisma.$queryRaw<Array<{ d: string; c: number }>>(
        Prisma.sql`SELECT to_char(date_trunc('day', "created_at"), 'YYYY-MM-DD') AS d, COUNT(*)::int AS c FROM "users" WHERE "created_at" >= ${since} GROUP BY 1 ORDER BY 1`,
      ),
      this.prisma.$queryRaw<Array<{ d: string; c: number }>>(
        Prisma.sql`SELECT to_char(date_trunc('day', "last_login_at"), 'YYYY-MM-DD') AS d, COUNT(*)::int AS c FROM "users" WHERE "last_login_at" >= ${since} GROUP BY 1 ORDER BY 1`,
      ),
      this.prisma.$queryRaw<Array<{ d: string; c: number }>>(
        Prisma.sql`SELECT to_char(date_trunc('day', "created_at"), 'YYYY-MM-DD') AS d, COUNT(*)::int AS c FROM "applications" WHERE "created_at" >= ${since} GROUP BY 1 ORDER BY 1`,
      ),
      this.prisma.subscription.groupBy({
        by: ['planCode'],
        where: { status: 'ACTIVE', endsAt: { gt: now } },
        _count: { _all: true },
      }),
      this.prisma.user.count({ where: { profiles: { some: {} } } }),
      this.prisma.user.count({ where: { resumes: { some: {} } } }),
      this.prisma.user.count({ where: { applications: { some: {} } } }),
      this.prisma.application.count({ where: { createdAt: { gte: since } } }),
      this.prisma.aiGeneration.count({ where: { createdAt: { gte: since } } }),
      this.prisma.resume.count({ where: { createdAt: { gte: since } } }),
    ]);

    const paid = activePlans.reduce((acc, p) => acc + p._count._all, 0);
    const pct = (n: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);
    return {
      windowDays: days,
      since: since.toISOString(),
      generatedAt: now.toISOString(),
      totals: {
        users: total,
        suspended,
        newInWindow,
        activeInWindow,
        webActiveInWindow: webActive,
        extensionActiveInWindow: extActive,
        recruiters: byRole.find((r) => r.role === 'RECRUITER')?._count._all ?? 0,
        admins: byRole.find((r) => r.role === 'ADMIN')?._count._all ?? 0,
      },
      byRole: byRole.map((r) => ({ key: r.role, count: r._count._all })),
      byProvider: byProvider.map((r) => ({ key: r.authProvider, count: r._count._all })),
      byPlan: [
        { key: 'FREE', count: Math.max(0, total - paid) },
        ...activePlans.map((p) => ({ key: p.planCode, count: p._count._all })),
      ],
      funnel: [
        { key: 'Signed up', count: total, pct: 100 },
        { key: 'Created a profile', count: withProfile, pct: pct(withProfile) },
        { key: 'Uploaded a resume', count: withResume, pct: pct(withResume) },
        { key: 'Tracked an application', count: withApplication, pct: pct(withApplication) },
      ],
      engagement: { applicationsInWindow, aiGenerationsInWindow: aiInWindow, resumesInWindow },
      series: {
        signups: fillSeries(signups.map((r) => ({ d: r.d, count: r.c })), since, days, ['count']),
        logins: fillSeries(logins.map((r) => ({ d: r.d, count: r.c })), since, days, ['count']),
        applications: fillSeries(appsSeries.map((r) => ({ d: r.d, count: r.c })), since, days, ['count']),
      },
    };
  }

  /* ------------------------------------------------------- payment analytics */

  async analyticsPayments(daysRaw?: string | number) {
    const { days, since, now } = window(daysRaw);
    const soon = new Date(now.getTime() + 7 * DAY_MS);
    const stuckBefore = new Date(now.getTime() - 3600_000);
    const [allByStatus, windowByStatus, byPlan, byCycle, byGateway, series, activeSubs, expiringSoon, recentFailed, stuckPending] =
      await Promise.all([
        this.prisma.paymentTransaction.groupBy({ by: ['status'], _count: { _all: true }, _sum: { amountInr: true } }),
        this.prisma.paymentTransaction.groupBy({
          by: ['status'],
          where: { createdAt: { gte: since } },
          _count: { _all: true },
          _sum: { amountInr: true },
        }),
        this.prisma.paymentTransaction.groupBy({
          by: ['planCode'],
          where: { status: 'COMPLETED', createdAt: { gte: since } },
          _count: { _all: true },
          _sum: { amountInr: true },
        }),
        this.prisma.paymentTransaction.groupBy({
          by: ['billingCycle'],
          where: { status: 'COMPLETED', createdAt: { gte: since } },
          _count: { _all: true },
          _sum: { amountInr: true },
        }),
        this.prisma.paymentTransaction.groupBy({
          by: ['gateway'],
          where: { createdAt: { gte: since } },
          _count: { _all: true },
          _sum: { amountInr: true },
        }),
        this.prisma.$queryRaw<Array<{ d: string; revenue: number; ok: number; failed: number }>>(
          Prisma.sql`SELECT to_char(date_trunc('day', "created_at"), 'YYYY-MM-DD') AS d,
            COALESCE(SUM("amount_inr") FILTER (WHERE "status" = 'COMPLETED'), 0)::int AS revenue,
            (COUNT(*) FILTER (WHERE "status" = 'COMPLETED'))::int AS ok,
            (COUNT(*) FILTER (WHERE "status" = 'FAILED'))::int AS failed
            FROM "payment_transactions" WHERE "created_at" >= ${since} GROUP BY 1 ORDER BY 1`,
        ),
        this.prisma.subscription.groupBy({
          by: ['planCode', 'billingCycle'],
          where: { status: 'ACTIVE', endsAt: { gt: now } },
          _count: { _all: true },
          _sum: { amountInr: true },
        }),
        this.prisma.subscription.count({ where: { status: 'ACTIVE', endsAt: { gt: now, lte: soon } } }),
        this.prisma.paymentTransaction.findMany({
          where: { status: 'FAILED' },
          orderBy: { createdAt: 'desc' },
          take: 8,
          select: { id: true, planCode: true, billingCycle: true, amountInr: true, gateway: true, createdAt: true, user: { select: { email: true } } },
        }),
        this.prisma.paymentTransaction.count({ where: { status: 'PENDING', createdAt: { lt: stuckBefore } } }),
      ]);

    const sumOf = (rows: typeof windowByStatus, status: string) => rows.find((r) => r.status === status);
    const okWin = sumOf(windowByStatus, 'COMPLETED');
    const failedWin = sumOf(windowByStatus, 'FAILED');
    const refundedWin = sumOf(windowByStatus, 'REFUNDED');
    const revenueWin = okWin?._sum.amountInr ?? 0;
    const okCount = okWin?._count._all ?? 0;
    const failedCount = failedWin?._count._all ?? 0;
    const mrr = activeSubs.reduce((acc, s) => acc + (s._sum.amountInr ?? 0) / monthsOf(s.billingCycle), 0);

    return {
      windowDays: days,
      since: since.toISOString(),
      generatedAt: now.toISOString(),
      currency: 'INR',
      totals: {
        revenueInWindow: revenueWin,
        revenueAllTime: sumOf(allByStatus, 'COMPLETED')?._sum.amountInr ?? 0,
        paymentsInWindow: windowByStatus.reduce((a, r) => a + r._count._all, 0),
        completedInWindow: okCount,
        failedInWindow: failedCount,
        refundedInWindow: refundedWin?._count._all ?? 0,
        refundedAmountInWindow: refundedWin?._sum.amountInr ?? 0,
        averageOrderValue: okCount ? Math.round(revenueWin / okCount) : 0,
        successRate: okCount + failedCount ? Math.round((okCount / (okCount + failedCount)) * 1000) / 10 : null,
        activeSubscriptions: activeSubs.reduce((a, s) => a + s._count._all, 0),
        estimatedMrr: Math.round(mrr),
        expiringIn7Days: expiringSoon,
        stuckPending,
      },
      byStatus: windowByStatus.map((r) => ({ key: r.status, count: r._count._all, amount: r._sum.amountInr ?? 0 })),
      byPlan: byPlan.map((r) => ({ key: r.planCode, count: r._count._all, amount: r._sum.amountInr ?? 0 })),
      byCycle: byCycle.map((r) => ({ key: r.billingCycle, count: r._count._all, amount: r._sum.amountInr ?? 0 })),
      byGateway: byGateway.map((r) => ({ key: r.gateway, count: r._count._all, amount: r._sum.amountInr ?? 0 })),
      series: fillSeries(
        series.map((r) => ({ d: r.d, revenue: r.revenue, ok: r.ok, failed: r.failed })),
        since,
        days,
        ['revenue', 'ok', 'failed'],
      ),
      recentFailed,
    };
  }

  /* -------------------------------------------------------------- companies */

  async listCompanies(params: { q?: string; page?: string | number; limit?: string | number }) {
    const page = Math.max(1, Math.floor(Number(params.page) || 1));
    const n = Number(params.limit);
    const limit = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 50) : 20;
    const q = (params.q ?? '').trim().slice(0, 120);
    const filter = q ? Prisma.sql`AND j."company_name" ILIKE ${likePattern(q)}` : Prisma.empty;

    const [rows, totalRows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{ name: string; jobs: number; active_jobs: number; pending_jobs: number; recruiters: number; applications: number }>
      >(Prisma.sql`
        SELECT j."company_name" AS name,
          COUNT(*)::int AS jobs,
          (COUNT(*) FILTER (WHERE j."is_board_active" AND j."approval_status" = 'APPROVED'))::int AS active_jobs,
          (COUNT(*) FILTER (WHERE j."approval_status" = 'PENDING_APPROVAL'))::int AS pending_jobs,
          COUNT(DISTINCT j."recruiter_user_id")::int AS recruiters,
          COALESCE(SUM(ac.c), 0)::int AS applications
        FROM "jobs" j
        LEFT JOIN (SELECT "job_id", COUNT(*) AS c FROM "applications" GROUP BY "job_id") ac ON ac."job_id" = j."id"
        WHERE j."company_name" <> '' ${filter}
        GROUP BY j."company_name"
        ORDER BY COUNT(*) DESC, j."company_name" ASC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`),
      this.prisma.$queryRaw<Array<{ c: number }>>(
        Prisma.sql`SELECT COUNT(DISTINCT j."company_name")::int AS c FROM "jobs" j WHERE j."company_name" <> '' ${filter}`,
      ),
    ]);

    const names = rows.map((r) => r.name);
    const [recruiterUsers, careerPages] = names.length
      ? await Promise.all([
          this.prisma.user.groupBy({
            by: ['companyName'],
            where: { role: 'RECRUITER', companyName: { in: names } },
            _count: { _all: true },
          }),
          this.prisma.careerPage.findMany({
            where: { companyName: { in: names } },
            select: { companyName: true, isActive: true },
          }),
        ])
      : [[], []];
    const recruiterAccounts = new Map(recruiterUsers.map((r) => [r.companyName ?? '', r._count._all]));
    const pages = new Map<string, number>();
    for (const p of careerPages) pages.set(p.companyName, (pages.get(p.companyName) ?? 0) + 1);

    const total = totalRows[0]?.c ?? 0;
    return {
      items: rows.map((r) => ({
        name: r.name,
        jobs: r.jobs,
        activeJobs: r.active_jobs,
        pendingJobs: r.pending_jobs,
        recruiterJobsOwners: r.recruiters,
        recruiterAccounts: recruiterAccounts.get(r.name) ?? 0,
        applications: r.applications,
        careerPages: pages.get(r.name) ?? 0,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getCompany(nameRaw: string) {
    const name = nameRaw.trim().slice(0, 200);
    if (!name) throw new BadRequestException('Company name is required.');
    const [recruiters, jobs, careerPages, jobCount] = await Promise.all([
      this.prisma.user.findMany({
        where: { role: 'RECRUITER', companyName: { equals: name, mode: 'insensitive' } },
        select: { id: true, email: true, displayName: true, companyDomain: true, isActive: true, lastLoginAt: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.job.findMany({
        where: { companyName: { equals: name, mode: 'insensitive' } },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          title: true,
          location: true,
          isBoardActive: true,
          approvalStatus: true,
          applicationMode: true,
          createdAt: true,
          _count: { select: { applications: true } },
        },
      }),
      this.prisma.careerPage.findMany({
        where: { companyName: { equals: name, mode: 'insensitive' } },
        select: { id: true, url: true, platform: true, isActive: true, lastSyncedAt: true, totalSyncedCount: true },
        take: 20,
      }),
      this.prisma.job.count({ where: { companyName: { equals: name, mode: 'insensitive' } } }),
    ]);
    if (!jobCount && !recruiters.length && !careerPages.length) throw new NotFoundException('Company not found');
    return { name, jobCount, recruiters, jobs, careerPages };
  }

  async setCompanyJobsVisible(admin: AuditActor, nameRaw: string, active: boolean, ip?: string) {
    const name = nameRaw.trim().slice(0, 200);
    if (!name) throw new BadRequestException('Company name is required.');
    const res = await this.prisma.job.updateMany({
      where: { companyName: { equals: name, mode: 'insensitive' } },
      data: { isBoardActive: active },
    });
    await this.audit.log(admin, active ? 'company.jobs_shown' : 'company.jobs_hidden', { type: 'company', id: name }, { jobs: res.count }, ip);
    return { company: name, jobsUpdated: res.count, active };
  }

  async setCompanyRecruitersActive(admin: AuditActor, nameRaw: string, active: boolean, ip?: string) {
    const name = nameRaw.trim().slice(0, 200);
    if (!name) throw new BadRequestException('Company name is required.');
    const targets = await this.prisma.user.findMany({
      where: { role: 'RECRUITER', companyName: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    const ids = targets.map((t) => t.id).filter((id) => id !== admin.userId);
    if (ids.length) {
      await this.prisma.user.updateMany({ where: { id: { in: ids } }, data: { isActive: active } });
      if (!active) await this.revokeSessions(ids);
    }
    await this.audit.log(admin, active ? 'company.recruiters_activated' : 'company.recruiters_suspended', { type: 'company', id: name }, { recruiters: ids.length }, ip);
    return { company: name, recruitersUpdated: ids.length, active };
  }

  /* -------------------------------------------------------------- recruiters */

  /** Suspending an account must also end its sessions, otherwise a refresh token keeps it logged in. */
  private async revokeSessions(userIds: string[]) {
    await this.prisma.refreshToken.updateMany({
      where: { userId: { in: userIds }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async updateRecruiter(
    admin: AuditActor,
    recruiterId: string,
    dto: { isActive?: boolean; displayName?: string | null; companyName?: string | null; companyDomain?: string | null; jobsVisible?: boolean },
    ip?: string,
  ) {
    const recruiter = await this.prisma.user.findFirst({ where: { id: recruiterId, role: 'RECRUITER' }, select: { id: true } });
    if (!recruiter) throw new NotFoundException('Recruiter not found');
    const data: Prisma.UserUpdateInput = {};
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.displayName !== undefined) data.displayName = dto.displayName?.trim() || null;
    if (dto.companyName !== undefined) data.companyName = dto.companyName?.trim() || null;
    if (dto.companyDomain !== undefined) data.companyDomain = dto.companyDomain?.trim().toLowerCase() || null;
    const updated = await this.prisma.user.update({
      where: { id: recruiterId },
      data,
      select: { id: true, email: true, displayName: true, companyName: true, companyDomain: true, isActive: true },
    });
    if (dto.isActive === false) await this.revokeSessions([recruiterId]);
    let jobsUpdated: number | undefined;
    if (dto.jobsVisible !== undefined) {
      jobsUpdated = (await this.prisma.job.updateMany({ where: { recruiterUserId: recruiterId }, data: { isBoardActive: dto.jobsVisible } })).count;
    }
    await this.audit.log(admin, 'recruiter.updated', { type: 'user', id: recruiterId }, { ...dto, jobsUpdated }, ip);
    return { ...updated, jobsUpdated };
  }

  /** One application with contact details. Opening it is itself audited: every look at candidate PII is on record. */
  async getRecruiterApplicationDetail(admin: AuditActor, applicationId: string, ip?: string) {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, job: { recruiterUserId: { not: null } } },
      include: {
        profile: {
          select: {
            fullName: true,
            email: true,
            phone: true,
            location: true,
            currentDesignation: true,
            experienceYears: true,
            linkedinUrl: true,
            githubUrl: true,
            portfolioUrl: true,
          },
        },
        resume: { select: { id: true, fileName: true, fileType: true } },
        answers: { orderBy: { createdAt: "asc" }, select: { id: true, question: true, questionType: true, answer: true } },
        job: { select: { id: true, title: true, companyName: true, recruiter: { select: { id: true, email: true, companyName: true } } } },
      },
    });
    if (!app) throw new NotFoundException("Application not found");
    await this.audit.log(admin, "recruiter_application.viewed", { type: "application", id: applicationId }, { jobId: app.job.id }, ip);
    return app;
  }
}
