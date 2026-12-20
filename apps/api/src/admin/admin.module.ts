import {
  BadRequestException,
  Body,
  ParseUUIDPipe,
  UseInterceptors,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AdminAuditInterceptor } from './admin-audit.interceptor';
import { AdminInsightsController } from './admin-insights.controller';
import { AdminAuditService, AdminInsightsService } from './admin-insights.service';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import type { BillingCycle, PlanCode } from '@applypilot/shared-types';
import {
  ADMIN_SYNC_ATS_PLATFORMS,
  ADMIN_SYNC_ROLE_PRESETS,
  CURATED_ATS_BOARD_TOKENS,
  resolvePlanPricing,
} from '@applypilot/config';
import {
  adminBulkDeleteJobsSchema,
  adminBulkSyncAtsSchema,
  adminGrantPlanSchema,
  adminJobApprovalSchema,
  adminSyncAtsSchema,
  adminSyncScrapedJobsSchema,
  adminUpdateJobSchema,
  adminUpdateUserSchema,
  createCareerPagesBulkSchema,
  syncCareerPagesBatchSchema,
  testCareerPagesSchema,
  updateApplicationStatusSchema,
  updateCareerPageSchema,
} from '@applypilot/validation';
import type { JobDetails } from '@applypilot/shared-types';
import { AuthModule } from '../auth/auth.module';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtStrategy } from '../auth/jwt.strategy';
import { summarizeAiKeys } from '../common/ai-keys.util';
import { clampPage } from '../common/job-access';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { detectCareerPageMeta } from '../job-sources/job-sources.module';
import { JobsModule, JobsService, parseDeadlineDate } from '../jobs/jobs.module';
import { MailerService } from '../mailer/mailer.module';
import { PrismaService } from '../prisma/prisma.module';
import { QueueService } from '../queue/queue.module';

interface KeysetCursor {
  ts: string;
  id: string;
}

export type ActivityEventType =
  | 'APPLICATION'
  | 'EXTENSION_AUTOFILL'
  | 'AI_CALL'
  | 'PAYMENT'
  | 'USER_SIGNUP'
  | 'JOB_INGESTED';

export interface UnifiedActivityEvent {
  id: string;
  type: ActivityEventType;
  surface: 'EXTENSION' | 'WEB' | 'SYSTEM';
  timestamp: string;
  actorEmail: string | null;
  actorUserId: string | null;
  title: string;
  subtitle: string;
  status: string;
  badgeTone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  metadata: Record<string, unknown>;
}

function encodeCursor(ts: Date | string, id: string): string {
  const iso = ts instanceof Date ? ts.toISOString() : new Date(ts).toISOString();
  return Buffer.from(JSON.stringify({ ts: iso, id }), 'utf8').toString('base64url');
}

function decodeCursor(raw?: string): KeysetCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      ts?: string;
      id?: string;
    };
    if (!parsed.ts || !parsed.id || Number.isNaN(Date.parse(parsed.ts))) return null;
    return { ts: parsed.ts, id: parsed.id };
  } catch {
    return null;
  }
}

const APPLICATION_STATUSES = new Set([
  'SAVED',
  'SHORTLISTED',
  'READY_TO_APPLY',
  'AWAITING_APPROVAL',
  'APPLIED',
  'INTERVIEW',
  'ASSESSMENT',
  'REJECTED',
  'OFFER',
  'WITHDRAWN',
]);

function clampLimit(raw?: string | number, fallback = 25, max = 100): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(Math.max(Math.floor(num), 5), max);
}

const GOD_VIEW_CACHE_KEY = 'admin:god-view:v2';
const GOD_VIEW_TTL_SEC = 30;

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly queueService?: QueueService,
    @Optional() private readonly jobsService?: JobsService,
    @Optional() private readonly mailerService?: MailerService,
    @Optional() private readonly jwtStrategy?: JwtStrategy,
  ) {}

  private async invalidateGodViewCache() {
    try {
      const redis = this.queueService?.getRedisClient();
      if (redis) await redis.del(GOD_VIEW_CACHE_KEY);
    } catch {
      // ignore cache errors when Redis is unavailable
    }
  }

  /**
   * Reads PostgreSQL reltuples estimate first for massive (>50k row) tables so
   * God View stays O(1) even past 1,000,000+ rows, falling back to exact count
   * while tables are small/medium.
   */
  private async fastTableCount(tableName: string, exactFn: () => Promise<number>): Promise<{
    count: number;
    estimated: boolean;
  }> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ reltuples: number }>>`
        SELECT reltuples::bigint AS reltuples
        FROM pg_class
        WHERE relname = ${tableName}
        LIMIT 1
      `;
      const est = Number(rows?.[0]?.reltuples ?? 0);
      if (Number.isFinite(est) && est > 50_000) {
        return { count: Math.round(est), estimated: true };
      }
    } catch {
      // Fall back to exact count in unit tests or non-PG mocks
    }
    return { count: await exactFn(), estimated: false };
  }

  async getGodViewOverview(force = false) {
    const started = Date.now();
    if (!force) {
      try {
        const redis = this.queueService?.getRedisClient();
        if (redis) {
          const cached = await redis.get(GOD_VIEW_CACHE_KEY);
          if (cached) {
            const parsed = JSON.parse(cached) as Record<string, unknown>;
            return { ...parsed, cacheHit: true, queryTimeMs: Date.now() - started };
          }
        }
      } catch {
        // continue without cache
      }
    }

    const now = new Date();
    const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [
      usersTotalMeta,
      activeUsers,
      googleUsers,
      adminUsers,
      activeExt24h,
      activeWeb24h,
      activeSubscriptionsGrouped,
      completedPaymentsAgg,
      jobsTotalMeta,
      jobsBySourceRaw,
      appsTotalMeta,
      appsByStatusRaw,
      aiTotalMeta,
      aiByProviderRaw,
      sessionsTotalMeta,
      resumesTotalMeta,
      recentUsers,
      recentPayments,
    ] = await Promise.all([
      this.fastTableCount('users', () => this.prisma.user.count()),
      this.prisma.user.count({ where: { isActive: true } }),
      this.prisma.user.count({ where: { authProvider: 'GOOGLE' } }),
      this.prisma.user.count({ where: { role: 'ADMIN' } }),
      this.prisma.user.count({ where: { lastExtensionSeenAt: { gte: last24h } } }),
      this.prisma.user.count({ where: { lastWebSeenAt: { gte: last24h } } }),
      this.prisma.subscription.groupBy({
        by: ['planCode', 'billingCycle'],
        where: { status: 'ACTIVE', endsAt: { gt: now } },
        _count: { _all: true },
      }),
      this.prisma.paymentTransaction.aggregate({
        where: { status: 'COMPLETED' },
        _sum: { amountInr: true },
        _count: true,
      }),
      this.fastTableCount('jobs', () => this.prisma.job.count()),
      this.prisma.jobSource.findMany({
        take: 25,
        include: { _count: { select: { jobs: true } } },
      }),
      this.fastTableCount('applications', () => this.prisma.application.count()),
      this.prisma.application.groupBy({
        by: ['status'],
        _count: { status: true },
      }),
      this.fastTableCount('ai_generations', () => this.prisma.aiGeneration.count()),
      this.prisma.aiGeneration.groupBy({
        by: ['provider'],
        _count: { provider: true },
      }),
      this.fastTableCount('automation_sessions', () => this.prisma.automationSession.count()),
      this.fastTableCount('resumes', () => this.prisma.resume.count()),
      this.prisma.user.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 8,
        select: {
          id: true,
          email: true,
          role: true,
          authProvider: true,
          isActive: true,
          createdAt: true,
          lastLoginAt: true,
        },
      }),
      this.prisma.paymentTransaction.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 8,
        include: { user: { select: { email: true } } },
      }),
    ]);

    let dbHealthy = true;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      dbHealthy = false;
    }

    const planCounts: Record<PlanCode, number> = { FREE: 0, STARTER: 0, PRO: 0, MAX: 0 };
    const cycleCounts: Record<BillingCycle, number> = {
      MONTHLY: 0,
      YEARLY: 0,
      THREE_MONTH_PASS: 0,
    };
    let activePaid = 0;
    for (const row of activeSubscriptionsGrouped) {
      const cnt = row._count._all;
      planCounts[row.planCode] = (planCounts[row.planCode] || 0) + cnt;
      cycleCounts[row.billingCycle] = (cycleCounts[row.billingCycle] || 0) + cnt;
      if (row.planCode !== 'FREE') activePaid += cnt;
    }

    const payload = {
      users: {
        total: usersTotalMeta.count,
        estimated: usersTotalMeta.estimated,
        active: activeUsers,
        suspended: Math.max(0, usersTotalMeta.count - activeUsers),
        googleUsers,
        localUsers: Math.max(0, usersTotalMeta.count - googleUsers),
        admins: adminUsers,
        activeExtension24h: activeExt24h,
        activeWeb24h: activeWeb24h,
      },
      subscriptions: {
        activePaid,
        byPlan: planCounts,
        byCycle: cycleCounts,
      },
      revenue: {
        totalCompletedInr: completedPaymentsAgg._sum.amountInr ?? 0,
        completedCount: completedPaymentsAgg._count ?? 0,
      },
      jobsAndApplications: {
        totalJobs: jobsTotalMeta.count,
        totalApplications: appsTotalMeta.count,
        totalAutomationSessions: sessionsTotalMeta.count,
        totalResumes: resumesTotalMeta.count,
        jobsBySource: jobsBySourceRaw.map((s) => ({
          name: s.name,
          sourceType: s.sourceType,
          count: s._count.jobs,
        })),
        applicationsByStatus: appsByStatusRaw.map((a) => ({
          status: a.status,
          count: a._count.status,
        })),
      },
      ai: {
        totalGenerations: aiTotalMeta.count,
        byProvider: aiByProviderRaw.map((g) => ({
          provider: g.provider,
          count: g._count.provider,
        })),
      },
      recentUsers,
      recentPayments: recentPayments.map((p) => ({
        ...p,
        userEmail: p.user.email,
      })),
      system: {
        database: dbHealthy ? 'up' : 'down',
        paymentGateway:
          process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? 'RAZORPAY' : 'SANDBOX',
        googleAuthEnabled: Boolean(
          process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
        ),
        redisCache: Boolean(this.queueService?.getRedisClient()),
        serverTime: new Date().toISOString(),
      },
      cacheHit: false,
      queryTimeMs: Date.now() - started,
    };

    try {
      const redis = this.queueService?.getRedisClient();
      if (redis) {
        await redis.set(GOD_VIEW_CACHE_KEY, JSON.stringify(payload), 'EX', GOD_VIEW_TTL_SEC);
      }
    } catch {
      // ignore cache write failure
    }

    return payload;
  }

  /**
   * 1M+ user safe keyset cursor pagination + batched groupBy counts ONLY for the
   * current page (<= 100 user IDs), avoiding OFFSET scans & per-row correlated counts.
   */
  async listUsers(params: {
    q?: string;
    role?: string;
    surface?: string;
    status?: string;
    plan?: string;
    cursor?: string;
    limit?: string | number;
  }) {
    const started = Date.now();
    const limit = clampLimit(params.limit, 25, 100);
    const decoded = decodeCursor(params.cursor);
    const q = params.q?.trim();
    const now = new Date();
    const fiveMinsAgo = new Date(now.getTime() - 5 * 60 * 1000);

    const whereConditions: Array<Record<string, unknown>> = [];
    if (q) {
      whereConditions.push({
        OR: [
          { email: { contains: q, mode: 'insensitive' } },
          { displayName: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (params.role === 'ADMIN' || params.role === 'USER') {
      whereConditions.push({ role: params.role });
    }
    if (params.status === 'ACTIVE') {
      whereConditions.push({ isActive: true });
    } else if (params.status === 'SUSPENDED') {
      whereConditions.push({ isActive: false });
    }

    if (params.surface === 'EXTENSION') {
      whereConditions.push({
        OR: [{ lastExtensionSeenAt: { not: null } }, { lastClientSurface: 'EXTENSION' }],
      });
    } else if (params.surface === 'WEB') {
      whereConditions.push({
        OR: [{ lastWebSeenAt: { not: null } }, { lastClientSurface: 'WEB' }],
      });
    } else if (params.surface === 'ONLINE') {
      whereConditions.push({
        OR: [
          { lastExtensionSeenAt: { gte: fiveMinsAgo } },
          { lastWebSeenAt: { gte: fiveMinsAgo } },
        ],
      });
    }

    if (params.plan === 'STARTER' || params.plan === 'PRO' || params.plan === 'MAX') {
      whereConditions.push({
        subscriptions: {
          some: { planCode: params.plan, status: 'ACTIVE', endsAt: { gt: now } },
        },
      });
    } else if (params.plan === 'FREE') {
      whereConditions.push({
        subscriptions: {
          none: { status: 'ACTIVE', endsAt: { gt: now }, planCode: { not: 'FREE' } },
        },
      });
    }

    if (decoded) {
      const cursorDate = new Date(decoded.ts);
      whereConditions.push({
        OR: [
          { createdAt: { lt: cursorDate } },
          { AND: [{ createdAt: cursorDate }, { id: { lt: decoded.id } }] },
        ],
      });
    }

    const where = whereConditions.length ? { AND: whereConditions } : {};

    const [rows, estMeta] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          email: true,
          role: true,
          authProvider: true,
          displayName: true,
          avatarUrl: true,
          isActive: true,
          lastLoginAt: true,
          lastWebSeenAt: true,
          lastExtensionSeenAt: true,
          lastClientSurface: true,
          createdAt: true,
          settings: { select: { aiProvider: true, preferences: true } },
          subscriptions: {
            where: { status: 'ACTIVE', endsAt: { gt: now } },
            orderBy: { endsAt: 'desc' },
            take: 1,
          },
        },
      }),
      this.fastTableCount('users', () => this.prisma.user.count()),
    ]);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const pageUserIds = pageRows.map((u) => u.id);

    // Fetch counts ONLY for the <= 100 users on the current page (4 fast index scans)
    const appCounts = new Map<string, number>();
    const extCounts = new Map<string, number>();
    const aiCounts = new Map<string, number>();
    const resumeCounts = new Map<string, number>();

    if (pageUserIds.length > 0) {
      const [appsGrp, extGrp, aiGrp, resGrp] = await Promise.all([
        this.prisma.application.groupBy({
          by: ['userId'],
          where: { userId: { in: pageUserIds } },
          _count: { _all: true },
        }),
        this.prisma.automationSession.groupBy({
          by: ['userId'],
          where: { userId: { in: pageUserIds } },
          _count: { _all: true },
        }),
        this.prisma.aiGeneration.groupBy({
          by: ['userId'],
          where: { userId: { in: pageUserIds } },
          _count: { _all: true },
        }),
        this.prisma.resume.groupBy({
          by: ['userId'],
          where: { userId: { in: pageUserIds } },
          _count: { _all: true },
        }),
      ]);
      for (const r of appsGrp) appCounts.set(r.userId, r._count._all);
      for (const r of extGrp) extCounts.set(r.userId, r._count._all);
      for (const r of aiGrp) aiCounts.set(r.userId, r._count._all);
      for (const r of resGrp) resumeCounts.set(r.userId, r._count._all);
    }

    const fiveMinsMs = fiveMinsAgo.getTime();
    const items = pageRows.map((u) => {
      const webMs = u.lastWebSeenAt ? new Date(u.lastWebSeenAt).getTime() : 0;
      const extMs = u.lastExtensionSeenAt ? new Date(u.lastExtensionSeenAt).getTime() : 0;
      const extCount = extCounts.get(u.id) ?? 0;
      const resCount = resumeCounts.get(u.id) ?? 0;

      return {
        id: u.id,
        email: u.email,
        role: u.role,
        authProvider: u.authProvider,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt,
        lastWebSeenAt: u.lastWebSeenAt,
        lastExtensionSeenAt: u.lastExtensionSeenAt,
        lastClientSurface: u.lastClientSurface,
        surfaceSummary: {
          activeWebNow: webMs > fiveMinsMs,
          activeExtensionNow: extMs > fiveMinsMs,
          usesExtension: Boolean(u.lastExtensionSeenAt || extCount > 0),
          usesWeb: Boolean(u.lastWebSeenAt || u.lastLoginAt || resCount > 0),
        },
        createdAt: u.createdAt,
        activeSubscription: u.subscriptions[0] ?? null,
        aiProvider: u.settings?.aiProvider ?? 'auto',
        hasPersonalAiKey: summarizeAiKeys(u.settings?.preferences).hasAnyCustomKey,
        counts: {
          applications: appCounts.get(u.id) ?? 0,
          automationSessions: extCount,
          aiGenerations: aiCounts.get(u.id) ?? 0,
          resumes: resCount,
        },
      };
    });

    const last = pageRows[pageRows.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
      hasMore,
      totalEstimated: estMeta.count,
      estimated: estMeta.estimated,
      queryTimeMs: Date.now() - started,
    };
  }

  async getUserDossier(userId: string) {
    const now = new Date();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        authProvider: true,
        googleId: true,
        displayName: true,
        avatarUrl: true,
        isActive: true,
        lastLoginAt: true,
        lastWebSeenAt: true,
        lastExtensionSeenAt: true,
        lastClientSurface: true,
        createdAt: true,
        updatedAt: true,
        settings: true,
        profiles: {
          orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            location: true,
            linkedinUrl: true,
            githubUrl: true,
            portfolioUrl: true,
            currentDesignation: true,
            experienceYears: true,
            expectedSalary: true,
            noticePeriod: true,
            preferences: true,
            isDefault: true,
            educations: true,
            experiences: true,
            projects: true,
            certifications: true,
            achievements: true,
            profileSkills: {
              include: { skill: { select: { name: true } } },
            },
            _count: { select: { educations: true, experiences: true, profileSkills: true } },
          },
        },
        resumes: {
          orderBy: { createdAt: 'desc' },
          take: 25,
          select: {
            id: true,
            fileName: true,
            fileType: true,
            fileSize: true,
            storagePath: true,
            parseStatus: true,
            isDefault: true,
            createdAt: true,
          },
        },
        subscriptions: { orderBy: { createdAt: 'desc' }, take: 20 },
        payments: { orderBy: { createdAt: 'desc' }, take: 30 },
        applications: {
          orderBy: { createdAt: 'desc' },
          take: 40,
          include: {
            job: { select: { title: true, companyName: true, location: true } },
            _count: { select: { answers: true } },
          },
        },
        automationSessions: {
          orderBy: { startedAt: 'desc' },
          take: 40,
          include: {
            job: { select: { title: true, companyName: true } },
          },
        },
        jobMatches: {
          orderBy: { matchScore: 'desc' },
          take: 25,
          include: {
            job: { select: { title: true, companyName: true, location: true } },
          },
        },
        notifications: {
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
        aiGenerations: {
          orderBy: { createdAt: 'desc' },
          take: 40,
          select: {
            id: true,
            provider: true,
            model: true,
            taskType: true,
            inputMetadata: true,
            createdAt: true,
          },
        },
        _count: {
          select: {
            profiles: true,
            resumes: true,
            applications: true,
            automationSessions: true,
            aiGenerations: true,
            jobMatches: true,
            payments: true,
          },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');

    const activeRefreshTokensCount = await this.prisma.refreshToken.count({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
    });

    const fiveMinsAgo = Date.now() - 5 * 60 * 1000;
    const webMs = user.lastWebSeenAt ? new Date(user.lastWebSeenAt).getTime() : 0;
    const extMs = user.lastExtensionSeenAt ? new Date(user.lastExtensionSeenAt).getTime() : 0;
    const extensionPlatforms = Array.from(
      new Set(user.automationSessions.map((s) => s.platform).filter(Boolean)),
    );

    return {
      ...user,
      activeRefreshTokensCount,
      clientSurface: {
        lastClientSurface: user.lastClientSurface,
        lastWebSeenAt: user.lastWebSeenAt,
        lastExtensionSeenAt: user.lastExtensionSeenAt,
        activeWebNow: webMs > fiveMinsAgo,
        activeExtensionNow: extMs > fiveMinsAgo,
        usesWeb: Boolean(
          user.lastWebSeenAt ||
            user.lastLoginAt ||
            user.profiles.length > 0 ||
            user.resumes.length > 0,
        ),
        usesExtension: Boolean(user.lastExtensionSeenAt || user.automationSessions.length > 0),
        extensionPlatforms,
        extensionAutofillCount: user._count.automationSessions,
      },
      aiKeySummary: summarizeAiKeys(user.settings?.preferences),
      settings: user.settings
        ? {
            automationMode: user.settings.automationMode,
            aiProvider: user.settings.aiProvider,
          }
        : null,
    };
  }

  async updateUser(
    actingAdminId: string,
    targetUserId: string,
    dto: { isActive?: boolean; role?: 'USER' | 'RECRUITER' | 'ADMIN'; displayName?: string | null },
  ) {
    if (actingAdminId === targetUserId) {
      if (dto.isActive === false) {
        throw new BadRequestException('Cannot suspend your own active admin account.');
      }
      if (dto.role === 'USER' || dto.role === 'RECRUITER') {
        throw new BadRequestException('Cannot demote your own admin role.');
      }
    }

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: {
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.role ? { role: dto.role } : {}),
        ...(dto.displayName !== undefined ? { displayName: dto.displayName } : {}),
      },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        displayName: true,
      },
    });
    if (dto.isActive === false || dto.role !== undefined) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: targetUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.jwtStrategy?.invalidate(targetUserId, true);
    }
    await this.invalidateGodViewCache();
    return updated;
  }

  async grantUserPlan(
    actingAdminEmail: string,
    targetUserId: string,
    dto: {
      planCode: PlanCode;
      billingCycle: BillingCycle;
      durationDays?: number;
      notes?: string;
    },
  ) {
    const target = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    if (!target) throw new NotFoundException('User not found');

    const { amountInr, durationDays: defaultDays } = resolvePlanPricing(
      dto.planCode,
      dto.billingCycle,
    );
    const days = dto.durationDays ?? defaultDays;
    const now = new Date();
    const endsAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

    const sub = await this.prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({
        where: { userId: targetUserId, status: 'ACTIVE' },
        data: { status: 'CANCELLED' },
      });

      const createdSub = await tx.subscription.create({
        data: {
          userId: targetUserId,
          planCode: dto.planCode,
          billingCycle: dto.billingCycle,
          status: dto.planCode === 'FREE' ? 'CANCELLED' : 'ACTIVE',
          amountInr: 0,
          startsAt: now,
          endsAt,
          autoRenew: false,
          metadata: { grantedBy: actingAdminEmail, catalogInr: amountInr, notes: dto.notes },
        },
      });

      await tx.paymentTransaction.create({
        data: {
          userId: targetUserId,
          subscriptionId: createdSub.id,
          gateway: 'ADMIN_GRANT',
          planCode: dto.planCode,
          billingCycle: dto.billingCycle,
          amountInr: 0,
          currency: 'INR',
          status: 'COMPLETED',
          gatewayOrderId: `admin_grant_${Date.now()}_${targetUserId.slice(0, 6)}`,
          gatewayPaymentId: `granted_by_${actingAdminEmail}`,
          metadata: { notes: dto.notes ?? 'Manual admin grant' },
        },
      });

      await tx.notification.create({
        data: {
          userId: targetUserId,
          type: 'ADMIN_PLAN_GRANTED',
          title: `Plan Updated: ${dto.planCode}`,
          message: `Administrator granted ${dto.planCode} (${dto.billingCycle.replace(/_/g, ' ')}) for ${days} days.`,
        },
      });

      return createdSub;
    });

    await this.invalidateGodViewCache();
    return sub;
  }

  /**
   * Keyset cursor-paginated Payments Ledger for millions of rows.
   */
  async listAllPayments(params: {
    status?: string;
    plan?: string;
    q?: string;
    cursor?: string;
    limit?: string | number;
  }) {
    const started = Date.now();
    const limit = clampLimit(params.limit, 25, 100);
    const decoded = decodeCursor(params.cursor);
    const q = params.q?.trim();

    const whereConditions: Array<Record<string, unknown>> = [];
    if (
      params.status === 'COMPLETED' ||
      params.status === 'PENDING' ||
      params.status === 'FAILED' ||
      params.status === 'REFUNDED'
    ) {
      whereConditions.push({ status: params.status });
    }
    if (
      params.plan === 'FREE' ||
      params.plan === 'STARTER' ||
      params.plan === 'PRO' ||
      params.plan === 'MAX'
    ) {
      whereConditions.push({ planCode: params.plan });
    }
    if (q) {
      whereConditions.push({
        OR: [
          { gatewayOrderId: { contains: q, mode: 'insensitive' } },
          { gatewayPaymentId: { contains: q, mode: 'insensitive' } },
          { user: { email: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    if (decoded) {
      const cursorDate = new Date(decoded.ts);
      whereConditions.push({
        OR: [
          { createdAt: { lt: cursorDate } },
          { AND: [{ createdAt: cursorDate }, { id: { lt: decoded.id } }] },
        ],
      });
    }

    const where = whereConditions.length ? { AND: whereConditions } : {};
    const rows = await this.prisma.paymentTransaction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        user: { select: { email: true, role: true } },
        subscription: { select: { status: true, endsAt: true } },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
      hasMore,
      queryTimeMs: Date.now() - started,
    };
  }

  /**
   * Unified chronological Activity Log stream across all platform tables with
   * type filter, surface filter, search, userId scoping, and timestamp keyset cursor.
   */
  async getGlobalActivity(params: {
    type?: string;
    surface?: string;
    q?: string;
    userId?: string;
    before?: string;
    limit?: string | number;
  }) {
    const started = Date.now();
    const limit = clampLimit(params.limit, 30, 100);
    const beforeDate =
      params.before && !Number.isNaN(Date.parse(params.before))
        ? new Date(params.before)
        : null;
    const q = params.q?.trim();
    const typeFilter = (params.type || 'ALL').toUpperCase();
    const surfaceFilter = (params.surface || 'ALL').toUpperCase();
    const userId = params.userId?.trim() || undefined;

    const wantsType = (t: ActivityEventType) => typeFilter === 'ALL' || typeFilter === t;
    const wantsSurface = (s: 'EXTENSION' | 'WEB' | 'SYSTEM') =>
      surfaceFilter === 'ALL' || surfaceFilter === s;

    const perTableTake = typeFilter === 'ALL' ? Math.min(limit, 25) : limit + 1;

    const [applications, sessions, aiGenerations, payments, signups, jobs] = await Promise.all([
      wantsType('APPLICATION') && wantsSurface('WEB')
        ? this.prisma.application.findMany({
            where: {
              ...(userId ? { userId } : {}),
              ...(beforeDate ? { createdAt: { lt: beforeDate } } : {}),
              ...(q
                ? {
                    OR: [
                      { sourcePlatform: { contains: q, mode: 'insensitive' } },
                      { user: { email: { contains: q, mode: 'insensitive' } } },
                      { job: { title: { contains: q, mode: 'insensitive' } } },
                      { job: { companyName: { contains: q, mode: 'insensitive' } } },
                    ],
                  }
                : {}),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: perTableTake,
            include: {
              user: { select: { id: true, email: true } },
              job: { select: { title: true, companyName: true } },
            },
          })
        : Promise.resolve([]),

      wantsType('EXTENSION_AUTOFILL') && wantsSurface('EXTENSION')
        ? this.prisma.automationSession.findMany({
            where: {
              ...(userId ? { userId } : {}),
              ...(beforeDate ? { startedAt: { lt: beforeDate } } : {}),
              ...(q
                ? {
                    OR: [
                      { platform: { contains: q, mode: 'insensitive' } },
                      { user: { email: { contains: q, mode: 'insensitive' } } },
                      { job: { title: { contains: q, mode: 'insensitive' } } },
                      { job: { companyName: { contains: q, mode: 'insensitive' } } },
                    ],
                  }
                : {}),
            },
            orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
            take: perTableTake,
            include: {
              user: { select: { id: true, email: true } },
              job: { select: { title: true, companyName: true } },
            },
          })
        : Promise.resolve([]),

      wantsType('AI_CALL') && (surfaceFilter === 'ALL' || surfaceFilter === 'EXTENSION' || surfaceFilter === 'WEB')
        ? this.prisma.aiGeneration.findMany({
            where: {
              ...(userId ? { userId } : {}),
              ...(beforeDate ? { createdAt: { lt: beforeDate } } : {}),
              ...(q
                ? {
                    OR: [
                      { provider: { contains: q, mode: 'insensitive' } },
                      { model: { contains: q, mode: 'insensitive' } },
                      { taskType: { contains: q, mode: 'insensitive' } },
                      { user: { email: { contains: q, mode: 'insensitive' } } },
                    ],
                  }
                : {}),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: perTableTake,
            include: { user: { select: { id: true, email: true } } },
          })
        : Promise.resolve([]),

      wantsType('PAYMENT') && (wantsSurface('WEB') || wantsSurface('SYSTEM'))
        ? this.prisma.paymentTransaction.findMany({
            where: {
              ...(userId ? { userId } : {}),
              ...(beforeDate ? { createdAt: { lt: beforeDate } } : {}),
              ...(q
                ? {
                    OR: [
                      { gatewayOrderId: { contains: q, mode: 'insensitive' } },
                      { gateway: { contains: q, mode: 'insensitive' } },
                      { user: { email: { contains: q, mode: 'insensitive' } } },
                    ],
                  }
                : {}),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: perTableTake,
            include: { user: { select: { id: true, email: true } } },
          })
        : Promise.resolve([]),

      wantsType('USER_SIGNUP') && wantsSurface('WEB')
        ? this.prisma.user.findMany({
            where: {
              ...(userId ? { id: userId } : {}),
              ...(beforeDate ? { createdAt: { lt: beforeDate } } : {}),
              ...(q
                ? {
                    OR: [
                      { email: { contains: q, mode: 'insensitive' } },
                      { displayName: { contains: q, mode: 'insensitive' } },
                    ],
                  }
                : {}),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: perTableTake,
            select: {
              id: true,
              email: true,
              authProvider: true,
              role: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),

      wantsType('JOB_INGESTED') && wantsSurface('SYSTEM') && !userId
        ? this.prisma.job.findMany({
            where: {
              ...(beforeDate ? { createdAt: { lt: beforeDate } } : {}),
              ...(q
                ? {
                    OR: [
                      { title: { contains: q, mode: 'insensitive' } },
                      { companyName: { contains: q, mode: 'insensitive' } },
                      { location: { contains: q, mode: 'insensitive' } },
                    ],
                  }
                : {}),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: perTableTake,
            include: { source: { select: { name: true, sourceType: true } } },
          })
        : Promise.resolve([]),
    ]);

    const merged: UnifiedActivityEvent[] = [];

    for (const a of applications) {
      merged.push({
        id: `app_${a.id}`,
        type: 'APPLICATION',
        surface: 'WEB',
        timestamp: new Date(a.createdAt).toISOString(),
        actorEmail: a.user.email,
        actorUserId: a.user.id,
        title: `Application: ${a.job.title} @ ${a.job.companyName}`,
        subtitle: `Platform: ${a.sourcePlatform}`,
        status: a.status,
        badgeTone: a.status === 'APPLIED' || a.status === 'OFFER' ? 'success' : 'info',
        metadata: {
          applicationId: a.id,
          sourcePlatform: a.sourcePlatform,
          applicationUrl: a.applicationUrl,
        },
      });
    }

    for (const s of sessions) {
      const logObj = (s.executionLog as Record<string, unknown> | null) ?? {};
      const filled = logObj.filledCount !== undefined ? `Filled ${String(logObj.filledCount)} fields` : null;
      merged.push({
        id: `ext_${s.id}`,
        type: 'EXTENSION_AUTOFILL',
        surface: 'EXTENSION',
        timestamp: new Date(s.startedAt).toISOString(),
        actorEmail: s.user.email,
        actorUserId: s.user.id,
        title: `Autofill (${s.platform}): ${s.job ? `${s.job.title} @ ${s.job.companyName}` : 'External Form'}`,
        subtitle: filled || `ATS Platform: ${s.platform}`,
        status: s.sessionStatus,
        badgeTone:
          s.sessionStatus === 'SUBMITTED' || s.sessionStatus === 'FILLED'
            ? 'success'
            : s.sessionStatus === 'FAILED'
              ? 'danger'
              : 'warning',
        metadata: {
          sessionId: s.id,
          platform: s.platform,
          executionLog: s.executionLog,
        },
      });
    }

    for (const g of aiGenerations) {
      const isExtTask = /AUTOFILL|FORM|EXTENSION|DROPDOWN/i.test(g.taskType);
      const surface: 'EXTENSION' | 'WEB' = isExtTask ? 'EXTENSION' : 'WEB';
      if (!wantsSurface(surface)) continue;
      merged.push({
        id: `ai_${g.id}`,
        type: 'AI_CALL',
        surface,
        timestamp: new Date(g.createdAt).toISOString(),
        actorEmail: g.user.email,
        actorUserId: g.user.id,
        title: `AI ${g.taskType.replace(/_/g, ' ')}`,
        subtitle: `${g.provider} · ${g.model}`,
        status: g.provider.toUpperCase(),
        badgeTone: 'neutral',
        metadata: {
          generationId: g.id,
          provider: g.provider,
          model: g.model,
          taskType: g.taskType,
          inputMetadata: g.inputMetadata,
        },
      });
    }

    for (const p of payments) {
      const surface: 'WEB' | 'SYSTEM' = p.gateway === 'ADMIN_GRANT' ? 'SYSTEM' : 'WEB';
      if (!wantsSurface(surface)) continue;
      merged.push({
        id: `pay_${p.id}`,
        type: 'PAYMENT',
        surface,
        timestamp: new Date(p.createdAt).toISOString(),
        actorEmail: p.user.email,
        actorUserId: p.user.id,
        title: `₹${p.amountInr} · ${p.planCode} (${p.billingCycle.replace(/_/g, ' ')})`,
        subtitle: `${p.gateway} · ${p.gatewayOrderId}`,
        status: p.status,
        badgeTone: p.status === 'COMPLETED' ? 'success' : p.status === 'FAILED' ? 'danger' : 'warning',
        metadata: {
          transactionId: p.id,
          gateway: p.gateway,
          amountInr: p.amountInr,
          planCode: p.planCode,
          billingCycle: p.billingCycle,
          orderId: p.gatewayOrderId,
        },
      });
    }

    for (const u of signups) {
      merged.push({
        id: `usr_${u.id}`,
        type: 'USER_SIGNUP',
        surface: 'WEB',
        timestamp: new Date(u.createdAt).toISOString(),
        actorEmail: u.email,
        actorUserId: u.id,
        title: `New Account: ${u.email}`,
        subtitle: `Auth: ${u.authProvider} · Role: ${u.role}`,
        status: u.authProvider,
        badgeTone: u.authProvider === 'GOOGLE' ? 'info' : 'neutral',
        metadata: {
          userId: u.id,
          authProvider: u.authProvider,
          role: u.role,
        },
      });
    }

    for (const j of jobs) {
      merged.push({
        id: `job_${j.id}`,
        type: 'JOB_INGESTED',
        surface: 'SYSTEM',
        timestamp: new Date(j.createdAt).toISOString(),
        actorEmail: null,
        actorUserId: null,
        title: `Job Ingested: ${j.title} @ ${j.companyName}`,
        subtitle: `${j.source.name} (${j.source.sourceType}) · ${j.location || 'Unspecified'}`,
        status: j.source.sourceType,
        badgeTone: 'neutral',
        metadata: {
          jobId: j.id,
          source: j.source.name,
          location: j.location,
        },
      });
    }

    merged.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    const hasMore = merged.length > limit;
    const events = merged.slice(0, limit);
    const last = events[events.length - 1];

    return {
      events,
      nextBefore: hasMore && last ? last.timestamp : null,
      hasMore,
      queryTimeMs: Date.now() - started,
    };
  }

  private buildAdminJobWhere(params: {
    q?: string;
    atsPlatform?: string;
    status?: string;
    approvalStatus?: string;
    syncGroup?: string;
    applicationMode?: string;
    feed?: string;
    dateField?: string;
    dateFrom?: string;
    dateTo?: string;
    olderThanDays?: number;
    jobIds?: string[];
  }): Prisma.JobWhereInput {
    const now = new Date();
    const q = params.q?.trim();
    const conditions: Prisma.JobWhereInput[] = [];

    if (params.jobIds && params.jobIds.length > 0) {
      conditions.push({ id: { in: params.jobIds } });
    }
    if (q) {
      conditions.push({
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { companyName: { contains: q, mode: 'insensitive' } },
          { location: { contains: q, mode: 'insensitive' } },
          { syncGroup: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (params.atsPlatform?.trim()) {
      conditions.push({ atsPlatform: params.atsPlatform.trim().toUpperCase() });
    }
    if (params.syncGroup?.trim() && params.syncGroup !== 'ALL') {
      conditions.push({ syncGroup: params.syncGroup.trim() });
    }
    if (params.applicationMode === 'OUR_PLATFORM' || params.applicationMode === 'EXTERNAL_PORTAL') {
      conditions.push({ applicationMode: params.applicationMode });
    }
    if (
      params.approvalStatus === 'APPROVED' ||
      params.approvalStatus === 'PENDING_APPROVAL' ||
      params.approvalStatus === 'REJECTED'
    ) {
      conditions.push({ approvalStatus: params.approvalStatus });
    }
    if (params.status === 'ACTIVE') {
      conditions.push({
        isBoardActive: true,
        approvalStatus: 'APPROVED',
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      });
    } else if (params.status === 'EXPIRED') {
      conditions.push({ expiresAt: { lte: now } });
    } else if (params.status === 'PAUSED') {
      conditions.push({ isBoardActive: false, approvalStatus: 'APPROVED' });
    } else if (params.status === 'PENDING_APPROVAL') {
      conditions.push({ approvalStatus: 'PENDING_APPROVAL' });
    } else if (params.status === 'REJECTED') {
      conditions.push({ approvalStatus: 'REJECTED' });
    }

    if (params.feed === 'RECRUITER') {
      conditions.push({ recruiterUserId: { not: null } });
    } else if (params.feed === 'EXTENSION') {
      conditions.push({ communityFillCount: { gt: 0 } });
    } else if (params.feed === 'ATS_SYNC') {
      conditions.push({ recruiterUserId: null, source: { sourceType: { not: 'MANUAL' } } });
    }

    const col = params.dateField === 'postedAt' ? 'postedAt' : 'createdAt';
    const range: Prisma.DateTimeFilter = {};
    if (params.dateFrom?.trim()) {
      const fromTs = Date.parse(params.dateFrom.trim());
      if (Number.isFinite(fromTs)) range.gte = new Date(fromTs);
    }
    if (params.dateTo?.trim()) {
      const raw = params.dateTo.trim();
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.999Z` : raw;
      const toTs = Date.parse(iso);
      if (Number.isFinite(toTs)) range.lte = new Date(toTs);
    }
    if (typeof params.olderThanDays === 'number' && Number.isFinite(params.olderThanDays)) {
      const cutoff = new Date(Date.now() - params.olderThanDays * 24 * 60 * 60 * 1000);
      range.lt = cutoff;
    }
    if (Object.keys(range).length > 0) {
      conditions.push({ [col]: range });
    }

    return conditions.length ? { AND: conditions } : {};
  }

  async listAdminJobs(params: {
    page?: number | string;
    limit?: number | string;
    q?: string;
    atsPlatform?: string;
    status?: string;
    approvalStatus?: string;
    syncGroup?: string;
    applicationMode?: string;
    feed?: string;
    dateField?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    const started = Date.now();
    const page = clampPage(params.page, 1, 1000);
    const limit = clampLimit(params.limit, 15, 50);
    const now = new Date();
    const where = this.buildAdminJobWhere(params);

    const [items, total, activeCount, expiredCount, recruiterCount, pendingApprovalCount, groupRows] =
      await Promise.all([
        this.prisma.job.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
          include: {
            source: { select: { name: true, sourceType: true } },
            recruiter: { select: { id: true, email: true, companyDomain: true, companyName: true } },
            _count: { select: { applications: true, automationSessions: true } },
          },
        }),
        this.prisma.job.count({ where }),
        this.prisma.job.count({
          where: {
            isBoardActive: true,
            approvalStatus: 'APPROVED',
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        }),
        this.prisma.job.count({ where: { expiresAt: { lte: now } } }),
        this.prisma.job.count({ where: { recruiterUserId: { not: null } } }),
        this.prisma.job.count({ where: { approvalStatus: 'PENDING_APPROVAL' } }),
        this.prisma.job.groupBy({
          by: ['syncGroup'],
          where: { syncGroup: { not: null } },
          _count: { _all: true },
        }),
      ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      stats: { activeCount, expiredCount, recruiterCount, pendingApprovalCount },
      facets: {
        syncGroups: groupRows
          .filter((g) => Boolean(g.syncGroup))
          .map((g) => ({ name: g.syncGroup as string, count: g._count._all }))
          .sort((a, b) => b.count - a.count),
      },
      queryTimeMs: Date.now() - started,
    };
  }

  async getAdminJobDetail(jobId: string) {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: {
        source: true,
        recruiter: { select: { id: true, email: true, companyDomain: true, companyName: true } },
        applications: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: {
            user: { select: { id: true, email: true } },
            profile: {
              select: {
                fullName: true,
                email: true,
                phone: true,
                location: true,
                linkedinUrl: true,
                githubUrl: true,
                portfolioUrl: true,
                currentDesignation: true,
                experienceYears: true,
                profileSkills: { include: { skill: { select: { name: true } } } },
              },
            },
            resume: { select: { id: true, fileName: true, fileType: true } },
            answers: {
              orderBy: { createdAt: 'asc' },
              select: { id: true, question: true, questionType: true, answer: true },
            },
          },
        },
        _count: { select: { applications: true, automationSessions: true, jobMatches: true } },
      },
    });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }

  async updateAdminJob(
    jobId: string,
    dto: {
      title?: string;
      companyName?: string;
      description?: string;
      location?: string | null;
      employmentType?: string | null;
      workMode?: string | null;
      salaryMin?: number | null;
      salaryMax?: number | null;
      currency?: string | null;
      atsPlatform?: string | null;
      syncGroup?: string | null;
      isBoardActive?: boolean;
      approvalStatus?: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED';
      approvalNotes?: string | null;
      applicationMode?: 'OUR_PLATFORM' | 'EXTERNAL_PORTAL';
      applicationUrl?: string;
      expiresAt?: string | null;
    },
  ) {
    const existing = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!existing) throw new NotFoundException('Job not found');

    const parsedExpires =
      dto.expiresAt !== undefined
        ? dto.expiresAt
          ? parseDeadlineDate(dto.expiresAt)
          : null
        : undefined;

    const approvalPatch: Prisma.JobUpdateInput =
      dto.approvalStatus !== undefined
        ? {
            approvalStatus: dto.approvalStatus,
            ...(dto.approvalStatus === 'APPROVED'
              ? {
                  approvedAt: existing.approvedAt ?? new Date(),
                  isBoardActive: dto.isBoardActive ?? true,
                }
              : { isBoardActive: false }),
          }
        : {};

    const updated = await this.prisma.job.update({
      where: { id: jobId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.companyName !== undefined ? { companyName: dto.companyName.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.location !== undefined ? { location: dto.location } : {}),
        ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
        ...(dto.workMode !== undefined ? { workMode: dto.workMode } : {}),
        ...(dto.salaryMin !== undefined ? { salaryMin: dto.salaryMin } : {}),
        ...(dto.salaryMax !== undefined ? { salaryMax: dto.salaryMax } : {}),
        ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
        ...(dto.atsPlatform !== undefined ? { atsPlatform: dto.atsPlatform } : {}),
        ...(dto.syncGroup !== undefined ? { syncGroup: dto.syncGroup } : {}),
        ...(dto.isBoardActive !== undefined && dto.approvalStatus === undefined
          ? { isBoardActive: dto.isBoardActive }
          : {}),
        ...(dto.approvalNotes !== undefined ? { approvalNotes: dto.approvalNotes } : {}),
        ...(dto.applicationMode !== undefined ? { applicationMode: dto.applicationMode } : {}),
        ...(dto.applicationUrl !== undefined ? { applicationUrl: dto.applicationUrl } : {}),
        ...(parsedExpires !== undefined ? { expiresAt: parsedExpires } : {}),
        ...approvalPatch,
      },
      include: {
        source: { select: { name: true, sourceType: true } },
        _count: { select: { applications: true, automationSessions: true } },
      },
    });
    await this.invalidateGodViewCache();
    return updated;
  }

  async approveOrRejectAdminJob(
    adminUserId: string,
    jobId: string,
    dto: {
      approvalStatus: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED';
      approvalNotes?: string | null;
      activateBoard?: boolean;
    },
  ) {
    const existing = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!existing) throw new NotFoundException('Job not found');

    const now = new Date();
    const isApproved = dto.approvalStatus === 'APPROVED';
    const notExpired = !existing.expiresAt || existing.expiresAt.getTime() > now.getTime();

    const updated = await this.prisma.job.update({
      where: { id: jobId },
      data: {
        approvalStatus: dto.approvalStatus,
        approvedAt: isApproved ? now : null,
        approvedByAdminId: isApproved ? adminUserId : null,
        ...(dto.approvalNotes !== undefined ? { approvalNotes: dto.approvalNotes?.trim() || null } : {}),
        isBoardActive: isApproved ? (dto.activateBoard ?? notExpired) : false,
      },
      include: {
        source: { select: { name: true, sourceType: true } },
        recruiter: { select: { id: true, email: true, companyDomain: true, companyName: true } },
        _count: { select: { applications: true, automationSessions: true } },
      },
    });
    await this.invalidateGodViewCache();
    return updated;
  }

  async bulkDeleteAdminJobs(dto: {
    syncGroup?: string;
    atsPlatform?: string;
    feed?: 'ALL' | 'RECRUITER' | 'EXTENSION' | 'ATS_SYNC';
    status?: 'ALL' | 'ACTIVE' | 'EXPIRED' | 'PAUSED' | 'PENDING_APPROVAL' | 'REJECTED';
    approvalStatus?: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED';
    dateField?: 'createdAt' | 'postedAt';
    dateFrom?: string;
    dateTo?: string;
    olderThanDays?: number;
    jobIds?: string[];
    dryRun?: boolean;
  }) {
    const hasFilter =
      Boolean(dto.syncGroup?.trim() && dto.syncGroup !== 'ALL') ||
      Boolean(dto.atsPlatform?.trim()) ||
      Boolean(dto.feed && dto.feed !== 'ALL') ||
      Boolean(dto.status && dto.status !== 'ALL') ||
      Boolean(dto.approvalStatus) ||
      Boolean(dto.dateFrom?.trim()) ||
      Boolean(dto.dateTo?.trim()) ||
      dto.olderThanDays !== undefined ||
      Boolean(dto.jobIds && dto.jobIds.length > 0);

    if (!hasFilter) {
      throw new BadRequestException(
        'Select at least one group, feed, status, date range, or job ID filter before bulk deleting.',
      );
    }

    const where = this.buildAdminJobWhere(dto);
    if (dto.dryRun) {
      const [matchedCount, sample] = await Promise.all([
        this.prisma.job.count({ where }),
        this.prisma.job.findMany({
          where,
          take: 5,
          orderBy: { createdAt: 'desc' },
          select: { id: true, title: true, companyName: true, syncGroup: true, createdAt: true },
        }),
      ]);
      return { dryRun: true, matchedCount, deletedCount: 0, sample };
    }

    const res = await this.prisma.job.deleteMany({ where });
    await this.invalidateGodViewCache();
    return { dryRun: false, deletedCount: res.count, matchedCount: res.count };
  }

  async deleteAdminJob(jobId: string) {
    const existing = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!existing) throw new NotFoundException('Job not found');
    await this.prisma.job.delete({ where: { id: jobId } });
    await this.invalidateGodViewCache();
    return { deleted: true, id: jobId };
  }

  async syncJobsFromAts(dto: {
    platform: string;
    boardToken?: string;
    careerUrl?: string;
    companyName?: string;
    syncGroup?: string;
  }) {
    if (!this.jobsService) {
      throw new BadRequestException('Jobs sync service unavailable.');
    }
    const res = await this.jobsService.syncAnyAts(dto);
    await this.invalidateGodViewCache();
    return res;
  }

  async bulkSyncJobsFromAts(dto: {
    platform: string;
    boardTokens?: string[];
    careerUrl?: string;
    keyword?: string;
    categories?: string[];
    syncGroup?: string;
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    minSalary?: number;
    postedAfter?: string;
    postedBefore?: string;
    postedWithinDays?: number;
    maxJobs?: number;
  }) {
    if (!this.jobsService) {
      throw new BadRequestException('Jobs sync service unavailable.');
    }
    const res = await this.jobsService.syncBulkAts(dto);
    await this.invalidateGodViewCache();
    return res;
  }

  async scrapeJobsPreview(dto: {
    platform: string;
    boardTokens?: string[];
    careerUrl?: string;
    keyword?: string;
    categories?: string[];
    syncGroup?: string;
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    minSalary?: number;
    postedAfter?: string;
    postedBefore?: string;
    postedWithinDays?: number;
    maxJobs?: number;
  }) {
    if (!this.jobsService) {
      throw new BadRequestException('Jobs sync service unavailable.');
    }
    return this.jobsService.scrapePreview(dto);
  }

  async syncScrapedJobsList(jobs: JobDetails[], syncGroup?: string) {
    if (!this.jobsService) {
      throw new BadRequestException('Jobs sync service unavailable.');
    }
    const res = await this.jobsService.saveScrapedJobs(jobs, syncGroup);
    await this.invalidateGodViewCache();
    return res;
  }

  async listAdminRecruiters(params: {
    page?: number | string;
    limit?: number | string;
    q?: string;
    domain?: string;
  }) {
    const started = Date.now();
    const page = clampPage(params.page, 1, 1000);
    const limit = clampLimit(params.limit, 15, 50);
    const q = params.q?.trim();
    const domain = params.domain?.trim().toLowerCase();

    const conditions: Prisma.UserWhereInput[] = [{ role: 'RECRUITER' }];
    if (domain) {
      conditions.push({ companyDomain: { contains: domain, mode: 'insensitive' } });
    }
    if (q) {
      conditions.push({
        OR: [
          { email: { contains: q, mode: 'insensitive' } },
          { displayName: { contains: q, mode: 'insensitive' } },
          { companyName: { contains: q, mode: 'insensitive' } },
          { companyDomain: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.UserWhereInput = { AND: conditions };
    const [recruiters, total, totalRecruiterJobs, totalRecruiterApplications] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          email: true,
          displayName: true,
          companyName: true,
          companyDomain: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
          recruiterJobs: {
            select: {
              id: true,
              title: true,
              applicationMode: true,
              salaryMin: true,
              isBoardActive: true,
              approvalStatus: true,
              expiresAt: true,
              _count: { select: { applications: true } },
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
      this.prisma.job.count({ where: { recruiterUserId: { not: null } } }),
      this.prisma.application.count({ where: { job: { recruiterUserId: { not: null } } } }),
    ]);

    const items = recruiters.map((r) => {
      const applicantsCount = r.recruiterJobs.reduce(
        (acc, job) => acc + (job._count?.applications ?? 0),
        0,
      );
      const activeJobsCount = r.recruiterJobs.filter(
        (j) => j.isBoardActive && (!j.expiresAt || j.expiresAt.getTime() > Date.now()),
      ).length;
      return {
        id: r.id,
        email: r.email,
        displayName: r.displayName,
        companyName: r.companyName,
        companyDomain: r.companyDomain,
        isActive: r.isActive,
        lastLoginAt: r.lastLoginAt,
        createdAt: r.createdAt,
        jobsCount: r.recruiterJobs.length,
        activeJobsCount,
        applicantsCount,
        jobs: r.recruiterJobs.slice(0, 5),
      };
    });

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      stats: {
        totalRecruiters: total,
        totalRecruiterJobs,
        totalRecruiterApplications,
      },
      queryTimeMs: Date.now() - started,
    };
  }

  async getAdminRecruiterDetail(recruiterId: string) {
    const recruiter = await this.prisma.user.findFirst({
      where: { id: recruiterId, role: 'RECRUITER' },
      select: {
        id: true,
        email: true,
        displayName: true,
        companyName: true,
        companyDomain: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        recruiterJobs: {
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            _count: { select: { applications: true, automationSessions: true } },
          },
        },
      },
    });
    if (!recruiter) throw new NotFoundException('Recruiter not found');

    // Candidate details are NOT bundled here: only counts and the latest few, without contact data or answers.
    // A single application's full details are opened on demand (and logged) via recruiter-applications/:id.
    const [statusCounts, latest] = await Promise.all([
      this.prisma.application.groupBy({
        by: ['status'],
        where: { job: { recruiterUserId: recruiterId } },
        _count: { _all: true },
      }),
      this.prisma.application.findMany({
        where: { job: { recruiterUserId: recruiterId } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          status: true,
          createdAt: true,
          profile: { select: { fullName: true } },
          job: { select: { id: true, title: true, companyName: true } },
        },
      }),
    ]);

    return {
      recruiter,
      applicationStats: statusCounts.map((s) => ({ status: s.status, count: s._count._all })),
      recentApplications: latest,
    };
  }

  /**
   * Applications are personal data, so they are never listed all at once: the admin must scope the list to one
   * recruiter or one company, results are paged, and only non-sensitive summary fields are returned. Contact
   * details, answers and resume are opened one application at a time through recruiter-applications/:id.
   */
  async listRecruiterApplications(params: {
    page?: number | string;
    limit?: number | string;
    q?: string;
    status?: string;
    recruiterId?: string;
    company?: string;
    domain?: string;
  }) {
    const started = Date.now();
    const page = Math.max(1, Math.floor(Number(params.page) || 1));
    const limit = clampLimit(params.limit, 10, 25);
    const q = params.q?.trim().slice(0, 120);
    const status = params.status?.trim().toUpperCase();
    const recruiterId = params.recruiterId?.trim();
    const company = params.company?.trim().slice(0, 200);
    const domain = params.domain?.trim().toLowerCase().slice(0, 200);

    if (!recruiterId && !company && !domain) {
      return {
        items: [],
        total: 0,
        page,
        limit,
        totalPages: 1,
        requiresScope: true,
        message: 'Choose a recruiter or a company to view its applications.',
        queryTimeMs: Date.now() - started,
      };
    }

    const conditions: Prisma.ApplicationWhereInput[] = [{ job: { recruiterUserId: { not: null } } }];
    if (recruiterId) conditions.push({ job: { recruiterUserId: recruiterId } });
    if (company) conditions.push({ job: { companyName: { equals: company, mode: 'insensitive' } } });
    if (domain) {
      conditions.push({ job: { recruiter: { companyDomain: { contains: domain, mode: 'insensitive' } } } });
    }
    if (status && status !== 'ALL') {
      if (!APPLICATION_STATUSES.has(status)) throw new BadRequestException('Unknown application status.');
      conditions.push({ status: status as Prisma.EnumApplicationStatusFilter['equals'] });
    }
    if (q) {
      conditions.push({
        OR: [
          { profile: { fullName: { contains: q, mode: 'insensitive' } } },
          { job: { title: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const where: Prisma.ApplicationWhereInput = { AND: conditions };
    const [items, total] = await Promise.all([
      this.prisma.application.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          status: true,
          createdAt: true,
          submittedAt: true,
          profile: { select: { fullName: true, currentDesignation: true } },
          job: {
            select: {
              id: true,
              title: true,
              companyName: true,
              recruiter: { select: { id: true, companyName: true } },
            },
          },
        },
      }),
      this.prisma.application.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      requiresScope: false,
      queryTimeMs: Date.now() - started,
    };
  }

  async updateRecruiterApplicationStatus(applicationId: string, status: string) {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, job: { recruiterUserId: { not: null } } },
    });
    if (!app) throw new NotFoundException('Recruiter application not found');

    const updated = await this.prisma.application.update({
      where: { id: applicationId },
      data: { status: status as never },
    });
    return updated;
  }

  getSmtpStatus() {
    if (!this.mailerService) {
      return {
        configured: false,
        driver: 'CONSOLE_DEV',
        host: null,
        port: null,
        secure: false,
        userMasked: null,
        from: 'ApplyJobs <noreply@applypilot.local>',
      };
    }
    return this.mailerService.getStatus();
  }

  async testSmtpDelivery(toEmail: string) {
    if (!this.mailerService) {
      throw new BadRequestException('Mailer service is not initialized.');
    }
    const cleanTo = (toEmail || '').trim().toLowerCase();
    if (!cleanTo || !cleanTo.includes('@')) {
      throw new BadRequestException('Valid recipient email address is required.');
    }
    const verified = await this.mailerService.verifySmtpConnection();
    const esc = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    const sent = await this.mailerService.sendMail({
      to: cleanTo,
      subject: 'ApplyJobs SMTP Test Email',
      text: `SMTP delivery test succeeded via ${verified.driver} (${verified.details}).`,
      html: `<p><strong>ApplyJobs SMTP test succeeded</strong> via <code>${esc(verified.driver)}</code>.</p><p>${esc(verified.details)}</p>`,
    });
    return {
      ok: true,
      to: cleanTo,
      driver: sent.delivery,
      messageId: sent.messageId ?? null,
      details: verified.details,
    };
  }

  // ==========================================================
  // CAREER PAGES REGISTRY (1-by-1 & Bulk Test -> Add -> Sync)
  // ==========================================================

  async listCareerPages(params: {
    page?: number | string;
    limit?: number | string;
    q?: string;
    platform?: string;
    activeOnly?: boolean;
  }) {
    const page = clampPage(params.page, 1, 1000);
    const limit = clampLimit(params.limit, 20, 100);
    const q = params.q?.trim();
    const conditions: Prisma.CareerPageWhereInput[] = [];

    if (q) {
      conditions.push({
        OR: [
          { companyName: { contains: q, mode: 'insensitive' } },
          { url: { contains: q, mode: 'insensitive' } },
          { syncGroup: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (params.platform?.trim()) {
      conditions.push({ platform: params.platform.trim().toUpperCase() });
    }
    if (params.activeOnly) {
      conditions.push({ isActive: true });
    }

    const where: Prisma.CareerPageWhereInput = conditions.length ? { AND: conditions } : {};
    const [items, total, activeCount, healthyCount, agg] = await Promise.all([
      this.prisma.careerPage.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.careerPage.count({ where }),
      this.prisma.careerPage.count({ where: { isActive: true } }),
      this.prisma.careerPage.count({ where: { lastTestOk: true } }),
      this.prisma.careerPage.aggregate({ _sum: { totalSyncedCount: true } }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      stats: {
        total,
        activeCount,
        healthyCount,
        totalSyncedJobs: agg._sum.totalSyncedCount ?? 0,
      },
    };
  }

  async testCareerPagesPreview(dto: {
    pages: Array<{ url: string; companyName?: string | null; platform?: string | null }>;
    categories?: string[];
    keyword?: string;
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    postedWithinDays?: number;
    postedAfter?: string;
    postedBefore?: string;
  }) {
    if (!this.jobsService) {
      throw new BadRequestException('Jobs service unavailable.');
    }

    const results = [];
    for (let i = 0; i < dto.pages.length; i += 5) {
      const chunk = dto.pages.slice(i, i + 5);
      const batchRes = await Promise.all(
        chunk.map((p) =>
          this.jobsService!.testCareerPage({
            url: p.url,
            companyName: p.companyName,
            platform: p.platform,
            categories: dto.categories,
            keyword: dto.keyword,
            location: dto.location,
            remoteOnly: dto.remoteOnly,
            employmentType: dto.employmentType,
            postedWithinDays: dto.postedWithinDays,
            postedAfter: dto.postedAfter,
            postedBefore: dto.postedBefore,
          }),
        ),
      );
      results.push(...batchRes.map(({ jobs: _jobs, ...summary }) => summary));
    }

    const reachableCount = results.filter((r) => r.ok).length;
    const totalJobsFound = results.reduce((acc, r) => acc + r.totalFetched, 0);
    const totalMatched = results.reduce((acc, r) => acc + r.matchedCount, 0);

    return {
      testedCount: results.length,
      reachableCount,
      failedCount: results.length - reachableCount,
      totalJobsFound,
      totalMatched,
      results,
    };
  }

  async addCareerPagesBulk(dto: {
    pages: Array<{
      url: string;
      companyName?: string | null;
      platform?: string | null;
      syncGroup?: string | null;
      defaultCategories?: string[] | null;
      defaultKeyword?: string | null;
      defaultLocation?: string | null;
      defaultEmpType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT' | null;
    }>;
  }) {
    const added = [];
    const skippedUrls: Array<{ url: string; reason: string }> = [];
    const seenBatchUrls = new Set<string>();

    for (const raw of dto.pages) {
      let meta: ReturnType<typeof detectCareerPageMeta>;
      try {
        meta = detectCareerPageMeta(raw.url);
      } catch (err) {
        skippedUrls.push({
          url: raw.url,
          reason: err instanceof Error ? err.message : 'Invalid career URL',
        });
        continue;
      }

      if (seenBatchUrls.has(meta.normalizedUrl)) {
        skippedUrls.push({ url: meta.normalizedUrl, reason: 'Duplicate URL in submission batch' });
        continue;
      }
      seenBatchUrls.add(meta.normalizedUrl);

      const existing = await this.prisma.careerPage.findUnique({
        where: { url: meta.normalizedUrl },
      });
      if (existing) {
        skippedUrls.push({ url: meta.normalizedUrl, reason: 'Already saved in Career Pages' });
        continue;
      }

      const created = await this.prisma.careerPage.create({
        data: {
          url: meta.normalizedUrl,
          companyName: raw.companyName?.trim() || meta.inferredCompany,
          platform: raw.platform?.trim().toUpperCase() || meta.detectedPlatform,
          syncGroup: raw.syncGroup?.trim() || null,
          defaultCategories: (raw.defaultCategories ?? []) as Prisma.InputJsonValue,
          defaultKeyword: raw.defaultKeyword?.trim() || null,
          defaultLocation: raw.defaultLocation?.trim() || null,
          defaultEmpType: raw.defaultEmpType || 'ALL',
          isActive: true,
        },
      });
      added.push(created);
    }

    return {
      addedCount: added.length,
      skippedCount: skippedUrls.length,
      items: added,
      skippedUrls,
    };
  }

  async updateCareerPage(
    id: string,
    dto: {
      url?: string;
      companyName?: string | null;
      platform?: string | null;
      syncGroup?: string | null;
      defaultCategories?: string[] | null;
      defaultKeyword?: string | null;
      defaultLocation?: string | null;
      defaultEmpType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT' | null;
      isActive?: boolean;
    },
  ) {
    const existing = await this.prisma.careerPage.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Career page not found');

    let nextUrl = existing.url;
    let detectedPlat = existing.platform;
    if (dto.url?.trim()) {
      const meta = detectCareerPageMeta(dto.url);
      nextUrl = meta.normalizedUrl;
      detectedPlat = meta.detectedPlatform;
    }

    return this.prisma.careerPage.update({
      where: { id },
      data: {
        ...(dto.url !== undefined ? { url: nextUrl } : {}),
        ...(dto.companyName !== undefined && dto.companyName ? { companyName: dto.companyName.trim() } : {}),
        ...(dto.platform !== undefined
          ? { platform: dto.platform?.trim().toUpperCase() || detectedPlat }
          : {}),
        ...(dto.syncGroup !== undefined ? { syncGroup: dto.syncGroup?.trim() || null } : {}),
        ...(dto.defaultCategories !== undefined
          ? { defaultCategories: (dto.defaultCategories ?? []) as Prisma.InputJsonValue }
          : {}),
        ...(dto.defaultKeyword !== undefined ? { defaultKeyword: dto.defaultKeyword?.trim() || null } : {}),
        ...(dto.defaultLocation !== undefined ? { defaultLocation: dto.defaultLocation?.trim() || null } : {}),
        ...(dto.defaultEmpType !== undefined ? { defaultEmpType: dto.defaultEmpType || 'ALL' } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async deleteCareerPage(id: string) {
    const existing = await this.prisma.careerPage.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Career page not found');
    await this.prisma.careerPage.delete({ where: { id } });
    return { deleted: true, id };
  }

  async testSavedCareerPage(
    id: string,
    overrides?: {
      categories?: string[];
      keyword?: string;
      location?: string;
      remoteOnly?: boolean;
      employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
      postedWithinDays?: number;
      postedAfter?: string;
      postedBefore?: string;
    },
  ) {
    if (!this.jobsService) throw new BadRequestException('Jobs service unavailable.');
    const page = await this.prisma.careerPage.findUnique({ where: { id } });
    if (!page) throw new NotFoundException('Career page not found');

    const defaultCats = Array.isArray(page.defaultCategories)
      ? (page.defaultCategories as string[])
      : undefined;

    const testRes = await this.jobsService.testCareerPage({
      url: page.url,
      companyName: page.companyName,
      platform: page.platform,
      syncGroup: page.syncGroup,
      categories: overrides?.categories ?? defaultCats,
      keyword: overrides?.keyword ?? (page.defaultKeyword || undefined),
      location: overrides?.location ?? (page.defaultLocation || undefined),
      remoteOnly: overrides?.remoteOnly,
      employmentType:
        overrides?.employmentType ??
        ((page.defaultEmpType as 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT' | null) || 'ALL'),
      postedWithinDays: overrides?.postedWithinDays,
      postedAfter: overrides?.postedAfter,
      postedBefore: overrides?.postedBefore,
    });

    const updated = await this.prisma.careerPage.update({
      where: { id },
      data: {
        platform: testRes.detectedPlatform || page.platform,
        lastTestedAt: new Date(),
        lastTestOk: testRes.ok,
        lastTestJobsCount: testRes.totalFetched,
        lastTestMessage: testRes.ok
          ? `Found ${testRes.totalFetched} live job(s), ${testRes.matchedCount} matched filters (${testRes.durationMs}ms)`
          : testRes.error || 'No jobs detected',
      },
    });

    const { jobs: _jobs, ...summary } = testRes;
    return { careerPage: updated, testResult: summary };
  }

  async syncSavedCareerPage(
    id: string,
    overrides?: {
      categories?: string[];
      keyword?: string;
      syncGroup?: string;
      location?: string;
      remoteOnly?: boolean;
      employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
      postedWithinDays?: number;
      postedAfter?: string;
      postedBefore?: string;
      maxJobsPerPage?: number;
    },
  ) {
    if (!this.jobsService) throw new BadRequestException('Jobs service unavailable.');
    const page = await this.prisma.careerPage.findUnique({ where: { id } });
    if (!page) throw new NotFoundException('Career page not found');

    const defaultCats = Array.isArray(page.defaultCategories)
      ? (page.defaultCategories as string[])
      : undefined;

    const res = await this.jobsService.syncCareerPageJobs({
      url: page.url,
      companyName: page.companyName,
      platform: page.platform,
      syncGroup: overrides?.syncGroup ?? page.syncGroup,
      categories: overrides?.categories ?? defaultCats,
      keyword: overrides?.keyword ?? (page.defaultKeyword || undefined),
      location: overrides?.location ?? (page.defaultLocation || undefined),
      remoteOnly: overrides?.remoteOnly,
      employmentType:
        overrides?.employmentType ??
        ((page.defaultEmpType as 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT' | null) || 'ALL'),
      postedWithinDays: overrides?.postedWithinDays,
      postedAfter: overrides?.postedAfter,
      postedBefore: overrides?.postedBefore,
      maxJobs: overrides?.maxJobsPerPage ?? 150,
    });

    const updated = await this.prisma.careerPage.update({
      where: { id },
      data: {
        platform: res.detectedPlatform || page.platform,
        lastTestedAt: new Date(),
        lastTestOk: res.ok,
        lastTestJobsCount: res.totalFetched,
        lastTestMessage: res.ok
          ? `Synced ${res.insertedCount} new (${res.duplicateSkippedCount} duplicates skipped)`
          : res.error || 'Sync returned 0 jobs',
        lastSyncedAt: new Date(),
        lastSyncedInserted: res.insertedCount,
        lastSyncedSkipped: res.duplicateSkippedCount,
        totalSyncedCount: { increment: res.insertedCount },
      },
    });
    await this.invalidateGodViewCache();

    return {
      careerPage: updated,
      totalFetched: res.totalFetched,
      matchedCount: res.matchedCount,
      insertedCount: res.insertedCount,
      duplicateSkippedCount: res.duplicateSkippedCount,
      ok: res.ok,
      error: res.error,
    };
  }

  async syncSavedCareerPagesBatch(dto: {
    ids?: string[];
    syncAllActive?: boolean;
    categories?: string[];
    keyword?: string;
    syncGroup?: string;
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    postedWithinDays?: number;
    postedAfter?: string;
    postedBefore?: string;
    maxJobsPerPage?: number;
  }) {
    const pages = dto.ids?.length
      ? await this.prisma.careerPage.findMany({ where: { id: { in: dto.ids } } })
      : dto.syncAllActive
        ? await this.prisma.careerPage.findMany({ where: { isActive: true } })
        : [];

    if (pages.length === 0) {
      throw new BadRequestException('Select at least one Career Page or choose Sync All Active.');
    }

    const breakdown: Array<{
      id: string;
      companyName: string;
      url: string;
      platform: string;
      ok: boolean;
      totalFetched: number;
      matchedCount: number;
      insertedCount: number;
      duplicateSkippedCount: number;
      error: string | null;
    }> = [];

    for (let i = 0; i < pages.length; i += 4) {
      const chunk = pages.slice(i, i + 4);
      const chunkResults = await Promise.all(
        chunk.map(async (p) => {
          const single = await this.syncSavedCareerPage(p.id, {
            categories: dto.categories,
            keyword: dto.keyword,
            syncGroup: dto.syncGroup,
            location: dto.location,
            remoteOnly: dto.remoteOnly,
            employmentType: dto.employmentType,
            postedWithinDays: dto.postedWithinDays,
            postedAfter: dto.postedAfter,
            postedBefore: dto.postedBefore,
            maxJobsPerPage: dto.maxJobsPerPage,
          });
          return {
            id: p.id,
            companyName: p.companyName,
            url: p.url,
            platform: single.careerPage.platform,
            ok: single.ok,
            totalFetched: single.totalFetched,
            matchedCount: single.matchedCount,
            insertedCount: single.insertedCount,
            duplicateSkippedCount: single.duplicateSkippedCount,
            error: single.error,
          };
        }),
      );
      breakdown.push(...chunkResults);
    }

    return {
      pagesSynced: breakdown.length,
      totalFetched: breakdown.reduce((a, b) => a + b.totalFetched, 0),
      totalMatched: breakdown.reduce((a, b) => a + b.matchedCount, 0),
      totalInserted: breakdown.reduce((a, b) => a + b.insertedCount, 0),
      totalDuplicatesSkipped: breakdown.reduce((a, b) => a + b.duplicateSkippedCount, 0),
      breakdown,
    };
  }
}

const careerPageActionSchema = z
  .object({
    categories: z.array(z.string().min(1).max(60)).max(20).optional(),
    keyword: z.string().max(180).optional(),
    syncGroup: z.string().max(120).optional(),
    location: z.string().max(180).optional(),
    remoteOnly: z.boolean().optional(),
    employmentType: z.enum(['ALL', 'INTERNSHIP', 'FULL_TIME', 'CONTRACT']).optional(),
    postedWithinDays: z.number().int().min(1).max(365).optional(),
    postedAfter: z.string().max(40).optional(),
    postedBefore: z.string().max(40).optional(),
    maxJobs: z.number().int().min(1).max(300).optional(),
    maxJobsPerPage: z.number().int().min(1).max(300).optional(),
  })
  .optional()
  .default({});

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminGuard)
@UseInterceptors(AdminAuditInterceptor)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('god-view')
  godView(@Query('force') force?: string) {
    return this.adminService.getGodViewOverview(force === '1' || force === 'true');
  }

  @Get('users')
  listUsers(
    @Query('q') q?: string,
    @Query('role') role?: string,
    @Query('surface') surface?: string,
    @Query('status') status?: string,
    @Query('plan') plan?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listUsers({ q, role, surface, status, plan, cursor, limit });
  }

  @Get('users/:id')
  getUserDossier(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getUserDossier(id);
  }

  @Patch('users/:id')
  updateUser(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adminUpdateUserSchema))
    body: { isActive?: boolean; role?: 'USER' | 'RECRUITER' | 'ADMIN'; displayName?: string | null },
  ) {
    return this.adminService.updateUser(admin.userId, id, body);
  }

  @Post('users/:id/grant-plan')
  grantPlan(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adminGrantPlanSchema))
    body: { planCode: PlanCode; billingCycle: BillingCycle; durationDays?: number; notes?: string },
  ) {
    return this.adminService.grantUserPlan(admin.email, id, body);
  }

  @Get('payments')
  listPayments(
    @Query('status') status?: string,
    @Query('plan') plan?: string,
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listAllPayments({ status, plan, q, cursor, limit });
  }

  @Get('activity')
  getActivity(
    @Query('type') type?: string,
    @Query('surface') surface?: string,
    @Query('q') q?: string,
    @Query('userId') userId?: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.getGlobalActivity({ type, surface, q, userId, before, limit });
  }

  @Get('ats/platforms')
  listSyncPlatforms() {
    return {
      excluded: ['INTERNSHALA'],
      platforms: ADMIN_SYNC_ATS_PLATFORMS,
      curatedBoards: CURATED_ATS_BOARD_TOKENS,
      rolePresets: ADMIN_SYNC_ROLE_PRESETS,
    };
  }

  @Get('jobs')
  listJobs(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('atsPlatform') atsPlatform?: string,
    @Query('status') status?: string,
    @Query('approvalStatus') approvalStatus?: string,
    @Query('syncGroup') syncGroup?: string,
    @Query('applicationMode') applicationMode?: string,
    @Query('feed') feed?: string,
    @Query('dateField') dateField?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.adminService.listAdminJobs({
      page,
      limit,
      q,
      atsPlatform,
      status,
      approvalStatus,
      syncGroup,
      applicationMode,
      feed,
      dateField,
      dateFrom,
      dateTo,
    });
  }

  @Get('jobs/:id')
  getJobDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getAdminJobDetail(id);
  }

  @Patch('jobs/:id')
  updateJob(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adminUpdateJobSchema))
    body: Record<string, unknown>,
  ) {
    return this.adminService.updateAdminJob(id, body);
  }

  @Patch('jobs/:id/approval')
  approveJob(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adminJobApprovalSchema))
    body: { approvalStatus: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED'; approvalNotes?: string | null; activateBoard?: boolean },
  ) {
    return this.adminService.approveOrRejectAdminJob(admin.userId, id, body);
  }

  @Post('jobs/bulk-delete')
  bulkDeleteJobs(
    @Body(new ZodValidationPipe(adminBulkDeleteJobsSchema))
    body: {
      syncGroup?: string;
      atsPlatform?: string;
      feed?: 'ALL' | 'RECRUITER' | 'EXTENSION' | 'ATS_SYNC';
      status?: 'ALL' | 'ACTIVE' | 'EXPIRED' | 'PAUSED' | 'PENDING_APPROVAL' | 'REJECTED';
      approvalStatus?: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED';
      dateField?: 'createdAt' | 'postedAt';
      dateFrom?: string;
      dateTo?: string;
      olderThanDays?: number;
      jobIds?: string[];
      dryRun?: boolean;
    },
  ) {
    return this.adminService.bulkDeleteAdminJobs(body);
  }

  @Delete('jobs/:id')
  deleteJob(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.deleteAdminJob(id);
  }

  @Post('jobs/sync')
  syncJobs(
    @Body(new ZodValidationPipe(adminSyncAtsSchema))
    body: { platform: string; boardToken?: string; careerUrl?: string; companyName?: string; syncGroup?: string },
  ) {
    return this.adminService.syncJobsFromAts(body);
  }

  @Post('jobs/bulk-sync')
  bulkSyncJobs(
    @Body(new ZodValidationPipe(adminBulkSyncAtsSchema))
    body: {
      platform: string;
      boardTokens?: string[];
      careerUrl?: string;
      keyword?: string;
      categories?: string[];
      syncGroup?: string;
      location?: string;
      remoteOnly?: boolean;
      employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
      minSalary?: number;
      postedAfter?: string;
      postedBefore?: string;
      postedWithinDays?: number;
      maxJobs?: number;
    },
  ) {
    return this.adminService.bulkSyncJobsFromAts(body);
  }

  @Post('jobs/scrape-preview')
  scrapePreview(
    @Body(new ZodValidationPipe(adminBulkSyncAtsSchema))
    body: {
      platform: string;
      boardTokens?: string[];
      careerUrl?: string;
      keyword?: string;
      categories?: string[];
      syncGroup?: string;
      location?: string;
      remoteOnly?: boolean;
      employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
      minSalary?: number;
      postedAfter?: string;
      postedBefore?: string;
      postedWithinDays?: number;
      maxJobs?: number;
    },
  ) {
    return this.adminService.scrapeJobsPreview(body);
  }

  @Post('jobs/sync-scraped')
  syncScraped(
    @Body(new ZodValidationPipe(adminSyncScrapedJobsSchema))
    body: { jobs: JobDetails[]; syncGroup?: string },
  ) {
    return this.adminService.syncScrapedJobsList(body.jobs, body.syncGroup);
  }

  @Get('recruiters')
  listRecruiters(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('domain') domain?: string,
  ) {
    return this.adminService.listAdminRecruiters({ page, limit, q, domain });
  }

  @Get('recruiters/:id')
  getRecruiterDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getAdminRecruiterDetail(id);
  }

  @Get('recruiter-applications')
  listRecruiterApplications(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('recruiterId') recruiterId?: string,
    @Query('company') company?: string,
    @Query('domain') domain?: string,
  ) {
    return this.adminService.listRecruiterApplications({ page, limit, q, status, recruiterId, company, domain });
  }

  @Patch('recruiter-applications/:id/status')
  updateRecruiterAppStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateApplicationStatusSchema))
    body: { status: string },
  ) {
    return this.adminService.updateRecruiterApplicationStatus(id, body.status);
  }

  @Get('smtp/status')
  getSmtpStatus() {
    return this.adminService.getSmtpStatus();
  }

  @Post('smtp/test')
  testSmtp(@Body(new ZodValidationPipe(z.object({ to: z.string().email().max(254) }))) body: { to: string }) {
    return this.adminService.testSmtpDelivery(body?.to || '');
  }

  @Get('career-pages')
  listCareerPages(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('platform') platform?: string,
    @Query('activeOnly') activeOnly?: string,
  ) {
    return this.adminService.listCareerPages({
      page,
      limit,
      q,
      platform,
      activeOnly: activeOnly === 'true' || activeOnly === '1',
    });
  }

  @Post('career-pages/test')
  testCareerPages(
    @Body(new ZodValidationPipe(testCareerPagesSchema))
    body: {
      pages: Array<{ url: string; companyName?: string | null; platform?: string | null }>;
      categories?: string[];
      keyword?: string;
      location?: string;
      remoteOnly?: boolean;
      employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
      postedWithinDays?: number;
      postedAfter?: string;
      postedBefore?: string;
    },
  ) {
    return this.adminService.testCareerPagesPreview(body);
  }

  @Post('career-pages')
  addCareerPages(
    @Body(new ZodValidationPipe(createCareerPagesBulkSchema))
    body: {
      pages: Array<{
        url: string;
        companyName?: string | null;
        platform?: string | null;
        syncGroup?: string | null;
        defaultCategories?: string[] | null;
        defaultKeyword?: string | null;
        defaultLocation?: string | null;
        defaultEmpType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT' | null;
      }>;
    },
  ) {
    return this.adminService.addCareerPagesBulk(body);
  }

  @Post('career-pages/sync-batch')
  syncCareerPagesBatch(
    @Body(new ZodValidationPipe(syncCareerPagesBatchSchema))
    body: {
      ids?: string[];
      syncAllActive?: boolean;
      categories?: string[];
      keyword?: string;
      syncGroup?: string;
      location?: string;
      remoteOnly?: boolean;
      employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
      postedWithinDays?: number;
      postedAfter?: string;
      postedBefore?: string;
      maxJobsPerPage?: number;
    },
  ) {
    return this.adminService.syncSavedCareerPagesBatch(body);
  }

  @Patch('career-pages/:id')
  updateCareerPage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateCareerPageSchema))
    body: Record<string, unknown>,
  ) {
    return this.adminService.updateCareerPage(id, body);
  }

  @Delete('career-pages/:id')
  deleteCareerPage(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.deleteCareerPage(id);
  }

  @Post('career-pages/:id/test')
  testSavedCareerPage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(careerPageActionSchema)) body: z.infer<typeof careerPageActionSchema>,
  ) {
    return this.adminService.testSavedCareerPage(id, body as never);
  }

  @Post('career-pages/:id/sync')
  syncSavedCareerPage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(careerPageActionSchema)) body: z.infer<typeof careerPageActionSchema>,
  ) {
    return this.adminService.syncSavedCareerPage(id, body as never);
  }
}

@Module({
  imports: [JobsModule, AuthModule],
  controllers: [AdminController, AdminInsightsController],
  providers: [AdminService, AdminGuard, AdminInsightsService, AdminAuditService, AdminAuditInterceptor],
  exports: [AdminService],
})
export class AdminModule {}
