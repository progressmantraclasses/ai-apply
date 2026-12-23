import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Optional,
  Param,
  Post,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JobSourceType, Prisma } from '@prisma/client';
import type { CustomQuestionField, JobDetails } from '@applypilot/shared-types';
import {
  applyOnPlatformSchema,
  createJobSchema,
  importJobUrlSchema,
  recordExtensionFillSchema,
  syncJobsSchema,
} from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { jobSearchSchema } from '@applypilot/validation';
import { canUserAccessJob, clampPage } from '../common/job-access';
import { AdminGuard } from '../auth/admin.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { inferSyncGroup } from '@applypilot/config';
import {
  JobSourcesModule,
  JobSourcesService,
  normalizeCanonicalJobUrl,
  normalizeCompanyTitleKey,
} from '../job-sources/job-sources.module';
import { CacheService } from '../common/cache.module';
import { buildJobFilterWhere, jobLevelData } from './job-filter';
import { parseJobFilterTypes } from '@applypilot/config';
import { PrismaService } from '../prisma/prisma.module';

const DEFAULT_EXTENSION_BOARD_TTL_DAYS = 21;
const BOARD_CACHE_TTL_SECONDS = Number(process.env.BOARD_CACHE_TTL_SECONDS || 20);
/** Header totals and platform counts do not depend on the search, so they are shared by every query and page. */
const BOARD_STATS_TTL_SECONDS = 60;
// Deep OFFSET pagination is O(offset); cap it (users refine filters instead of paging to page 5000).
const MAX_BOARD_PAGE = 200;

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

export function parseDeadlineDate(raw?: string | Date | null): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  const text = String(raw).trim();
  if (!text) return null;

  // Date-only YYYY-MM-DD -> keep valid through 23:59:59 UTC of that day
  const isoDateOnly = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    const dt = new Date(`${isoDateOnly[1]}-${isoDateOnly[2]}-${isoDateOnly[3]}T23:59:59.000Z`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]) - 1;
    const yr = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    const dt = new Date(Date.UTC(yr, month, day, 23, 59, 59));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  // Internshala / human formats: "15 Dec' 26" or "15 Dec 2026" or "Dec 15, 2026"
  const dmYWord = text.match(/^(\d{1,2})\s+([A-Za-z]+)'?\s*,?\s*'?(\d{2,4})$/);
  if (dmYWord) {
    const m = MONTH_MAP[dmYWord[2].toLowerCase()];
    if (m !== undefined) {
      const day = Number(dmYWord[1]);
      const yr = dmYWord[3].length === 2 ? 2000 + Number(dmYWord[3]) : Number(dmYWord[3]);
      const dt = new Date(Date.UTC(yr, m, day, 23, 59, 59));
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
  }

  const mdYWord = text.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{2,4})$/);
  if (mdYWord) {
    const m = MONTH_MAP[mdYWord[1].toLowerCase()];
    if (m !== undefined) {
      const day = Number(mdYWord[2]);
      const yr = mdYWord[3].length === 2 ? 2000 + Number(mdYWord[3]) : Number(mdYWord[3]);
      const dt = new Date(Date.UTC(yr, m, day, 23, 59, 59));
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function extractDeadlineFromText(text?: string | null): Date | null {
  if (!text) return null;
  const patterns = [
    /(?:apply\s*by|last\s*date(?:\s*to\s*apply)?|application\s*deadline|deadline|closes?\s*on|closing\s*date|valid\s*(?:through|until|till)|accepting\s*applications\s*until)\s*[:\-–]?\s*([0-9]{1,2}\s+[A-Za-z]{3,9}'?\s*,?\s*'?\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i,
  ];
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m?.[1]) {
      const dt = parseDeadlineDate(m[1]);
      if (dt) return dt;
    }
  }
  return null;
}

export function inferAtsPlatformFromUrl(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes('linkedin.com')) return 'LINKEDIN';
  if (lower.includes('myworkdayjobs.com') || lower.includes('workday.com')) return 'WORKDAY';
  if (lower.includes('greenhouse.io')) return 'GREENHOUSE';
  if (lower.includes('lever.co')) return 'LEVER';
  if (lower.includes('ashbyhq.com')) return 'ASHBY';
  if (lower.includes('internshala.com')) return 'INTERNSHALA';
  if (lower.includes('naukri.com')) return 'NAUKRI';
  if (lower.includes('unstop.com')) return 'UNSTOP';
  if (lower.includes('joinsuperset.com') || lower.includes('superset')) return 'SUPERSET';
  if (lower.includes('instahyre.com')) return 'INSTAHYRE';
  if (lower.includes('wellfound.com')) return 'WELLFOUND';
  if (lower.includes('smartrecruiters.com')) return 'SMARTRECRUITERS';
  if (lower.includes('icims.com')) return 'ICIMS';
  if (lower.includes('workable.com')) return 'WORKABLE';
  if (lower.includes('zohorecruit')) return 'ZOHO_RECRUIT';
  if (lower.includes('keka')) return 'KEKA';
  if (lower.includes('darwinbox')) return 'DARWINBOX';
  return 'GENERIC';
}

function defaultExtensionExpiry(from = new Date()): Date {
  return new Date(from.getTime() + DEFAULT_EXTENSION_BOARD_TTL_DAYS * 24 * 60 * 60 * 1000);
}

@Injectable()
export class JobsService {
  private lastPrunedAt = 0;
  /** Part of every list cache key; raised when this process puts a job on the board so it shows up immediately. */
  private boardEpoch = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSources: JobSourcesService,
    @Optional() private readonly cache?: CacheService,
  ) {}

  private async ensureSource(sourceType: JobSourceType) {
    const existing = await this.prisma.jobSource.findFirst({ where: { sourceType } });
    if (existing) return existing;
    return this.prisma.jobSource.create({
      data: {
        name: sourceType,
        sourceType,
        isActive: true,
      },
    });
  }

  /**
   * Automatically removes orphaned expired jobs from the Job Board and hides any
   * expired jobs that still have historical applications/sessions attached.
   */
  async pruneExpiredJobs(force = false): Promise<{ deactivated: number; deleted: number }> {
    const nowMs = Date.now();
    if (!force && nowMs - this.lastPrunedAt < 60_000) {
      return { deactivated: 0, deleted: 0 };
    }
    this.lastPrunedAt = nowMs;
    const now = new Date(nowMs);

    try {
      const deletedRes = await this.prisma.job.deleteMany({
        where: {
          expiresAt: { lte: now },
          applications: { none: {} },
          automationSessions: { none: {} },
        },
      });
      const updatedRes = await this.prisma.job.updateMany({
        where: {
          isBoardActive: true,
          expiresAt: { lte: now },
        },
        data: { isBoardActive: false },
      });
      return {
        deleted: deletedRes.count ?? 0,
        deactivated: updatedRes.count ?? 0,
      };
    } catch {
      return { deactivated: 0, deleted: 0 };
    }
  }

  private buildCanonicalKey(details: JobDetails): string | null {
    const cleanUrl = normalizeCanonicalJobUrl(details.applicationUrl);
    if (cleanUrl) return `url:${cleanUrl}`;
    const ct = normalizeCompanyTitleKey(details.companyName, details.title);
    if (ct) return `ct:${ct}`;
    return null;
  }

  private async findExistingDuplicateJob(
    sourceId: string,
    details: JobDetails,
    canonicalKey: string | null,
  ) {
    if (canonicalKey) {
      const byCanonical = await this.prisma.job.findFirst({
        where: { canonicalKey },
        include: { source: true },
      });
      if (byCanonical) return byCanonical;
    }

    if (details.externalJobId && this.prisma.job.findUnique) {
      const byExt = await this.prisma.job.findUnique({
        where: {
          sourceId_externalJobId: {
            sourceId,
            externalJobId: details.externalJobId,
          },
        },
        include: { source: true },
      });
      if (byExt) return byExt;
    }

    const byUrl = await this.prisma.job.findFirst({
      where: { applicationUrl: details.applicationUrl },
      include: { source: true },
    });
    if (byUrl) return byUrl;

    const cleanCompany = (details.companyName || '').trim();
    const cleanTitle = (details.title || '').trim();
    if (
      cleanCompany &&
      cleanTitle &&
      cleanCompany !== 'Company' &&
      cleanTitle !== 'Application Form'
    ) {
      const byCompanyTitle = await this.prisma.job.findFirst({
        where: {
          companyName: { equals: cleanCompany, mode: 'insensitive' },
          title: { equals: cleanTitle, mode: 'insensitive' },
        },
        include: { source: true },
      });
      if (byCompanyTitle) return byCompanyTitle;
    }

    return null;
  }

  async upsertNormalizedJob(
    details: JobDetails,
    opts?: { actorUserId?: string; actorRole?: string },
  ) {
    const res = await this.upsertNormalizedJobWithStatus(details, opts);
    return res.job;
  }

  async upsertNormalizedJobWithStatus(
    details: JobDetails,
    opts?: { actorUserId?: string; actorRole?: string },
  ): Promise<{
    job: Awaited<ReturnType<PrismaService['job']['create']>>;
    inserted: boolean;
    duplicateSkipped: boolean;
  }> {
    const isAdminActor = !opts?.actorRole || opts.actorRole === 'ADMIN';
    const source = await this.ensureSource(details.sourcePlatform as JobSourceType);
    const now = new Date();

    const metaDeadline =
      typeof details.metadata?.deadlineText === 'string'
        ? parseDeadlineDate(details.metadata.deadlineText)
        : null;
    const parsedExpiresAt =
      parseDeadlineDate(details.expiresAt ?? null) ??
      metaDeadline ??
      extractDeadlineFromText(details.description) ??
      (details.capturedViaExtension ? defaultExtensionExpiry(now) : null);

    const isBoardActive = isAdminActor
      ? parsedExpiresAt
        ? parsedExpiresAt.getTime() > now.getTime()
        : true
      : false;
    const resolvedAts =
      details.atsPlatform || inferAtsPlatformFromUrl(details.applicationUrl) || details.sourcePlatform;
    const canonicalKey = this.buildCanonicalKey(details);
    const resolvedSyncGroup =
      details.syncGroup ??
      (details.capturedViaExtension
        ? 'Extension Capture'
        : inferSyncGroup(details.title, details.description));

    const existing = await this.findExistingDuplicateJob(source.id, details, canonicalKey);
    if (existing) {
      // Non-admin users must never overwrite recruiter-owned or unapproved jobs or flip board visibility.
      if (!isAdminActor && (existing.recruiterUserId || existing.approvalStatus !== 'APPROVED')) {
        if (!canUserAccessJob(existing, opts?.actorUserId, opts?.actorRole)) {
          throw new NotFoundException('Job not found');
        }
        return { job: existing, inserted: false, duplicateSkipped: true };
      }
      const nextExpiry = isAdminActor ? (parsedExpiresAt ?? existing.expiresAt) : existing.expiresAt;
      const nextActive =
        isAdminActor && existing.approvalStatus === 'APPROVED'
          ? nextExpiry
            ? nextExpiry.getTime() > now.getTime()
            : true
          : existing.isBoardActive;
      const updated = await this.prisma.job.update({
        where: { id: existing.id },
        data: {
          ...(isAdminActor && details.title && details.title !== 'Application Form' ? { title: details.title } : {}),
          ...(isAdminActor && details.companyName && details.companyName !== 'Company'
            ? { companyName: details.companyName }
            : {}),
          ...(isAdminActor && details.location ? { location: details.location } : {}),
          ...(isAdminActor && details.employmentType ? { employmentType: details.employmentType } : {}),
          ...(isAdminActor
            ? jobLevelData({
                title: details.title && details.title !== 'Application Form' ? details.title : existing.title,
                description: details.description || existing.description,
                employmentType: details.employmentType || existing.employmentType,
              })
            : {}),
          ...(isAdminActor && details.workMode ? { workMode: details.workMode } : {}),
          ...(isAdminActor && details.salaryMin !== undefined ? { salaryMin: details.salaryMin } : {}),
          ...(isAdminActor && details.salaryMax !== undefined ? { salaryMax: details.salaryMax } : {}),
          atsPlatform: existing.atsPlatform || resolvedAts,
          ...(!existing.syncGroup && resolvedSyncGroup ? { syncGroup: resolvedSyncGroup } : {}),
          ...(!existing.canonicalKey && canonicalKey ? { canonicalKey } : {}),
          ...(isAdminActor && parsedExpiresAt ? { expiresAt: parsedExpiresAt } : {}),
          ...(isAdminActor ? { isBoardActive: nextActive } : {}),
          ...(details.capturedViaExtension
            ? {
                communityFillCount: { increment: 1 },
                lastFilledAt: now,
              }
            : {}),
        },
        include: { source: true },
      });
      return { job: updated, inserted: false, duplicateSkipped: true };
    }

    const baseMetadata =
      details.metadata && typeof details.metadata === 'object' && !Array.isArray(details.metadata)
        ? { ...details.metadata }
        : {};
    if (!isAdminActor && opts?.actorUserId) {
      baseMetadata.capturedByUserId = opts.actorUserId;
    }

    const created = await this.prisma.job.create({
      data: {
        sourceId: source.id,
        externalJobId: details.externalJobId ?? null,
        companyName: details.companyName,
        title: details.title,
        description: details.description,
        location: details.location ?? null,
        employmentType: details.employmentType ?? null,
        ...jobLevelData({ title: details.title, description: details.description, employmentType: details.employmentType }),
        workMode: details.workMode ?? null,
        salaryMin: details.salaryMin ?? null,
        salaryMax: details.salaryMax ?? null,
        currency: details.currency ?? null,
        applicationUrl: details.applicationUrl,
        atsPlatform: resolvedAts,
        syncGroup: resolvedSyncGroup,
        canonicalKey,
        approvalStatus: isAdminActor ? 'APPROVED' : 'PENDING_APPROVAL',
        postedAt: details.postedAt ? new Date(details.postedAt) : now,
        expiresAt: parsedExpiresAt,
        isBoardActive,
        communityFillCount: details.capturedViaExtension ? 1 : 0,
        lastFilledAt: details.capturedViaExtension ? now : null,
        metadata: baseMetadata as Prisma.InputJsonValue,
      },
      include: { source: true },
    });
    if (isBoardActive) this.boardEpoch += 1;
    return { job: created, inserted: true, duplicateSkipped: false };
  }

  /**
   * Called whenever any user fills or autofills a job form via Chrome Extension.
   * Persists the job onto the live Job Board until its application deadline expires.
   */
  async recordExtensionFill(input: {
    jobId?: string;
    url: string;
    title?: string;
    companyName?: string;
    description?: string;
    location?: string | null;
    employmentType?: string | null;
    workMode?: string | null;
    atsPlatform?: string | null;
    expiresAt?: string | null;
    filledCount?: number;
    actorUserId?: string;
    actorRole?: string;
  }) {
    const now = new Date();
    const explicitDeadline =
      parseDeadlineDate(input.expiresAt) ?? extractDeadlineFromText(input.description);
    const resolvedAts = input.atsPlatform || inferAtsPlatformFromUrl(input.url);

    let existing = input.jobId
      ? await this.prisma.job.findUnique({ where: { id: input.jobId } })
      : null;
    if (!existing) {
      existing = await this.prisma.job.findFirst({ where: { applicationUrl: input.url } });
    }

    if (existing) {
      // Never flip approval/visibility or mutate unapproved or recruiter-owned postings from an extension fill.
      if (existing.recruiterUserId || existing.approvalStatus !== 'APPROVED') {
        if (!canUserAccessJob(existing, input.actorUserId, input.actorRole)) {
          return existing;
        }
        return this.prisma.job.update({
          where: { id: existing.id },
          data: {
            communityFillCount: { increment: 1 },
            lastFilledAt: now,
          },
          include: { source: true },
        });
      }
      const nextExpiresAt = explicitDeadline ?? existing.expiresAt ?? defaultExtensionExpiry(now);
      const nextActive =
        existing.approvalStatus === 'APPROVED' && nextExpiresAt.getTime() > now.getTime();
      return this.prisma.job.update({
        where: { id: existing.id },
        data: {
          atsPlatform: existing.atsPlatform || resolvedAts,
          expiresAt: nextExpiresAt,
          isBoardActive: nextActive,
          communityFillCount: { increment: 1 },
          lastFilledAt: now,
          ...(input.location && !existing.location ? { location: input.location } : {}),
          ...(input.employmentType && !existing.employmentType
            ? { employmentType: input.employmentType }
            : {}),
          ...(input.workMode && !existing.workMode ? { workMode: input.workMode } : {}),
        },
        include: { source: true },
      });
    }

    const mappedSource: JobSourceType =
      resolvedAts === 'GREENHOUSE' ||
      resolvedAts === 'LEVER' ||
      resolvedAts === 'ASHBY' ||
      resolvedAts === 'WORKDAY' ||
      resolvedAts === 'LINKEDIN'
        ? (resolvedAts as JobSourceType)
        : 'MANUAL';

    return this.upsertNormalizedJob(
      {
        title: input.title || 'Application Form',
        companyName: input.companyName || 'Company',
        description: input.description || `Job filled via ApplyJobs Extension on ${input.url}`,
        location: input.location ?? undefined,
        employmentType: input.employmentType ?? undefined,
        workMode: input.workMode ?? undefined,
        applicationUrl: input.url,
        sourcePlatform: mappedSource,
        atsPlatform: resolvedAts,
        expiresAt: explicitDeadline ? explicitDeadline.toISOString() : defaultExtensionExpiry(now).toISOString(),
        capturedViaExtension: true,
      },
      { actorUserId: input.actorUserId, actorRole: input.actorRole },
    );
  }

  private buildActiveBoardWhere(params: {
    q?: string;
    location?: string;
    sourceType?: string;
    atsPlatform?: string;
    workMode?: string;
    employmentType?: string;
    /** Comma list of INTERNSHIP, FRESHER, FULL_TIME. Empty means every type. */
    jobTypes?: string;
    /** The candidate's years of experience; jobs asking for more are hidden. */
    experience?: number;
    closingWindow?: string;
    feed?: string;
  }): Prisma.JobWhereInput {
    const now = new Date();
    const conditions: Prisma.JobWhereInput[] = [
      { isBoardActive: true },
      { approvalStatus: 'APPROVED' },
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      { OR: [{ linkStatus: null }, { linkStatus: { not: 'DEAD' } }] },
    ];

    if (params.q?.trim()) {
      const q = params.q.trim();
      conditions.push({
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { companyName: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (params.location?.trim()) {
      conditions.push({ location: { contains: params.location.trim(), mode: 'insensitive' } });
    }
    if (params.workMode?.trim()) {
      conditions.push({ workMode: { contains: params.workMode.trim(), mode: 'insensitive' } });
    }
    if (params.employmentType?.trim()) {
      conditions.push({
        employmentType: { contains: params.employmentType.trim(), mode: 'insensitive' },
      });
    }
    conditions.push(
      ...buildJobFilterWhere({
        types: parseJobFilterTypes(params.jobTypes),
        experience: params.experience != null && Number.isFinite(Number(params.experience)) ? Number(params.experience) : null,
      }),
    );
    if (params.sourceType?.trim()) {
      conditions.push({ source: { sourceType: params.sourceType.trim() as JobSourceType } });
    }
    if (params.atsPlatform?.trim()) {
      conditions.push({ atsPlatform: params.atsPlatform.trim().toUpperCase() });
    }
    if (params.feed?.toUpperCase() === 'COMMUNITY') {
      conditions.push({ communityFillCount: { gt: 0 } });
    }
    if (params.closingWindow === '3D' || params.closingWindow === '7D') {
      const days = params.closingWindow === '3D' ? 3 : 7;
      const horizon = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      conditions.push({
        expiresAt: { gt: now, lte: horizon },
      });
    }

    return { AND: conditions };
  }

  async list(params: {
    q?: string;
    location?: string;
    sourceType?: string;
    atsPlatform?: string;
    workMode?: string;
    employmentType?: string;
    /** Comma list of INTERNSHIP, FRESHER, FULL_TIME. Empty means every type. */
    jobTypes?: string;
    /** The candidate's years of experience; jobs asking for more are hidden. */
    experience?: number;
    closingWindow?: string;
    feed?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) {
    const compute = () => this.computeList(params);
    // The list has no per-user data, so one result serves everyone asking for the same search and page.
    return this.cache ? this.cache.getOrSet(this.listKey('jobs', params), BOARD_CACHE_TTL_SECONDS, compute) : compute();
  }

  private listKey(prefix: string, params: object): string {
    const entries = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => [k, typeof v === 'string' ? v.trim().toLowerCase() : v] as const)
      .sort(([a], [b]) => a.localeCompare(b));
    return `${prefix}:${this.boardEpoch}:${JSON.stringify(entries)}`;
  }

  private async computeList(params: Parameters<JobsService['list']>[0]) {
    // NOTE: expiry pruning runs in the worker (see worker.ts); reads must never write.
    const page = clampPage(params.page, 1, MAX_BOARD_PAGE);
    const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
    const where = this.buildActiveBoardWhere(params);

    const orderBy: Prisma.JobOrderByWithRelationInput[] =
      params.sort === 'closing_soon'
        ? [{ expiresAt: 'asc' }, { createdAt: 'desc' }]
        : params.sort === 'popular'
          ? [{ communityFillCount: 'desc' }, { lastFilledAt: 'desc' }, { createdAt: 'desc' }]
          : [{ createdAt: 'desc' }];

    const [items, total] = await Promise.all([
      this.prisma.job.findMany({
        where,
        include: { source: true },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.job.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getBoard(params: {
    q?: string;
    location?: string;
    sourceType?: string;
    atsPlatform?: string;
    workMode?: string;
    employmentType?: string;
    /** Comma list of INTERNSHIP, FRESHER, FULL_TIME. Empty means every type. */
    jobTypes?: string;
    /** The candidate's years of experience; jobs asking for more are hidden. */
    experience?: number;
    closingWindow?: string;
    feed?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) {
    const [listResult, summary] = await Promise.all([
      this.list(params),
      this.cache
        ? this.cache.getOrSet(`board-stats:${this.boardEpoch}`, BOARD_STATS_TTL_SECONDS, () => this.computeBoardStats())
        : this.computeBoardStats(),
    ]);
    return { ...listResult, ...summary };
  }

  private async computeBoardStats() {
    const now = new Date();
    const threeDays = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    const activeBase: Prisma.JobWhereInput = {
      isBoardActive: true,
      approvalStatus: 'APPROVED',
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    };

    const [activeBoardTotal, communityLiveTotal, closingSoonTotal, platformGroups] =
      await Promise.all([
        this.prisma.job.count({ where: activeBase }),
        this.prisma.job.count({ where: { ...activeBase, communityFillCount: { gt: 0 } } }),
        this.prisma.job.count({
          where: { isBoardActive: true, approvalStatus: 'APPROVED', expiresAt: { gt: now, lte: threeDays } },
        }),
        this.prisma.job.groupBy({
          by: ['atsPlatform'],
          where: { ...activeBase, atsPlatform: { not: null } },
          _count: { _all: true },
        }),
      ]);

    return {
      stats: {
        activeBoardTotal,
        communityLiveTotal,
        closingSoonTotal,
      },
      facets: {
        atsPlatforms: platformGroups
          .filter((g) => Boolean(g.atsPlatform))
          .map((g) => ({ platform: g.atsPlatform as string, count: g._count._all }))
          .sort((a, b) => b.count - a.count),
      },
    };
  }

  async getById(id: string, actorUserId?: string, actorRole?: string) {
    const job = await this.prisma.job.findUnique({
      where: { id },
      include: { source: true },
    });
    if (!job || !canUserAccessJob(job, actorUserId, actorRole)) {
      throw new NotFoundException('Job not found');
    }
    return job;
  }

  async importUrl(url: string, opts?: { actorUserId?: string; actorRole?: string }) {
    const normalized = await this.jobSources.importFromUrl(url);
    return this.upsertNormalizedJob(normalized, opts);
  }

  async syncBoard(
    sourceType: string,
    boardToken: string,
    companyName?: string,
  ) {
    try {
      const jobs = await this.jobSources.fetchPublicBoard(sourceType, boardToken, companyName);
      const saved = [];
      for (const job of jobs.slice(0, 50)) {
        saved.push(await this.upsertNormalizedJob(job));
      }
      return { syncedCount: saved.length, jobs: saved };
    } catch (err) {
      throw new BadRequestException(
        `Unable to sync ${sourceType} board "${boardToken}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async syncAnyAts(input: {
    platform: string;
    boardToken?: string;
    careerUrl?: string;
    companyName?: string;
    syncGroup?: string;
  }) {
    try {
      const jobs = await this.jobSources.syncFromAtsOrUrl(input);
      const saved = [];
      let insertedCount = 0;
      let duplicateSkippedCount = 0;
      for (const job of jobs.slice(0, 50)) {
        const res = await this.upsertNormalizedJobWithStatus({
          ...job,
          ...(input.syncGroup?.trim() ? { syncGroup: input.syncGroup.trim() } : {}),
        });
        saved.push(res.job);
        if (res.inserted) insertedCount += 1;
        if (res.duplicateSkipped) duplicateSkippedCount += 1;
      }
      return {
        platform: input.platform.toUpperCase(),
        syncedCount: insertedCount,
        insertedCount,
        duplicateSkippedCount,
        jobs: saved,
      };
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        `Unable to sync ${input.platform}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async scrapePreview(input: {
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
    try {
      return await this.jobSources.syncBulkWithoutLink(input);
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        `Unable to scrape ${input.platform}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async saveScrapedJobs(jobs: JobDetails[], syncGroup?: string) {
    let insertedCount = 0;
    let duplicateSkippedCount = 0;
    const seenUrls = new Set<string>();
    const seenCt = new Set<string>();

    for (const job of jobs.slice(0, 500)) {
      if (
        (job.atsPlatform || '').toUpperCase() === 'INTERNSHALA' ||
        (job.applicationUrl || '').toLowerCase().includes('internshala.com')
      ) {
        continue;
      }
      const urlKey = normalizeCanonicalJobUrl(job.applicationUrl);
      const ctKey = normalizeCompanyTitleKey(job.companyName, job.title);
      if ((urlKey && seenUrls.has(urlKey)) || (ctKey && seenCt.has(ctKey))) {
        duplicateSkippedCount += 1;
        continue;
      }
      if (urlKey) seenUrls.add(urlKey);
      if (ctKey) seenCt.add(ctKey);

      const res = await this.upsertNormalizedJobWithStatus({
        ...job,
        ...(syncGroup?.trim() ? { syncGroup: syncGroup.trim() } : {}),
      });
      if (res.inserted) insertedCount += 1;
      if (res.duplicateSkipped) duplicateSkippedCount += 1;
    }
    return {
      syncedCount: insertedCount,
      insertedCount,
      duplicateSkippedCount,
    };
  }

  async syncBulkAts(input: {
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
    try {
      const bulk = await this.jobSources.syncBulkWithoutLink(input);
      let insertedCount = 0;
      let duplicateSkippedCount = bulk.inBatchDuplicatesRemoved;

      for (const job of bulk.jobs) {
        const res = await this.upsertNormalizedJobWithStatus(job);
        if (res.inserted) insertedCount += 1;
        if (res.duplicateSkipped) duplicateSkippedCount += 1;
      }
      return {
        platform: bulk.platform,
        boardsScanned: bulk.boardsScanned,
        boardsSucceeded: bulk.boardsSucceeded,
        fetchedTotal: bulk.fetchedTotal,
        matchedCount: bulk.matchedCount,
        syncedCount: insertedCount,
        insertedCount,
        duplicateSkippedCount,
        boardBreakdown: bulk.boardBreakdown,
      };
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        `Unable to bulk sync ${input.platform}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async testCareerPage(input: {
    url: string;
    companyName?: string | null;
    platform?: string | null;
    syncGroup?: string | null;
    keyword?: string;
    categories?: string[];
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    postedAfter?: string;
    postedBefore?: string;
    postedWithinDays?: number;
    maxJobs?: number;
  }) {
    return this.jobSources.testAndFilterCareerPage(input);
  }

  async syncCareerPageJobs(input: {
    url: string;
    companyName?: string | null;
    platform?: string | null;
    syncGroup?: string | null;
    keyword?: string;
    categories?: string[];
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    postedAfter?: string;
    postedBefore?: string;
    postedWithinDays?: number;
    maxJobs?: number;
  }) {
    const testRes = await this.jobSources.testAndFilterCareerPage(input);
    if (!testRes.ok && testRes.jobs.length === 0) {
      return {
        ...testRes,
        insertedCount: 0,
        duplicateSkippedCount: 0,
      };
    }
    const saved = await this.saveScrapedJobs(testRes.jobs, input.syncGroup?.trim() || undefined);
    return {
      ...testRes,
      insertedCount: saved.insertedCount,
      duplicateSkippedCount: saved.duplicateSkippedCount,
    };
  }

  /**
   * Lets a candidate apply directly on ApplyJobs ("OUR_PLATFORM" jobs) with 1 click
   * using their default CandidateProfile & Resume, notifying the recruiter.
   */
  async applyOnPlatform(
    userId: string,
    jobId: string,
    input?: {
      answers?: Array<{
        questionId: string;
        question: string;
        questionType: string;
        answer: string;
      }>;
      resumeId?: string;
    },
  ) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (
      !job ||
      job.approvalStatus !== 'APPROVED' ||
      !job.isBoardActive ||
      (job.expiresAt && job.expiresAt.getTime() <= Date.now())
    ) {
      throw new BadRequestException('This job opening is pending approval, inactive, or has expired.');
    }

    const customQuestions = Array.isArray(job.customQuestions)
      ? (job.customQuestions as unknown as CustomQuestionField[])
      : [];
    const submittedAnswers = input?.answers ?? [];
    const answerByQuestionId = new Map(submittedAnswers.map((a) => [a.questionId, a]));

    for (const q of customQuestions) {
      const provided = answerByQuestionId.get(q.id)?.answer?.trim() || '';
      if (q.required && !provided) {
        throw new BadRequestException(`Please answer required question: "${q.label}"`);
      }
      if (q.type === 'LINK' && provided && !/^https?:\/\//i.test(provided)) {
        throw new BadRequestException(`Please enter a valid URL starting with http(s):// for "${q.label}"`);
      }
    }

    const profile =
      (await this.prisma.candidateProfile.findFirst({
        where: { userId, isDefault: true },
      })) ?? (await this.prisma.candidateProfile.findFirst({ where: { userId } }));

    if (!profile) {
      throw new BadRequestException('Please complete your Candidate Profile before applying.');
    }

    let chosenResume = null;
    if (input?.resumeId) {
      chosenResume = await this.prisma.resume.findFirst({ where: { id: input.resumeId, userId } });
      if (!chosenResume) throw new BadRequestException('Selected resume was not found.');
    }
    const resume =
      chosenResume ??
      (await this.prisma.resume.findFirst({
        where: { userId, isDefault: true },
        orderBy: { createdAt: 'desc' },
      })) ??
      (await this.prisma.resume.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      }));

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.application.findFirst({
        where: { userId, jobId },
      });

      const app = existing
        ? await tx.application.update({
            where: { id: existing.id },
            data: {
              status: 'APPLIED',
              profileId: profile.id,
              resumeId: resume?.id ?? existing.resumeId,
              sourcePlatform: 'APPLYPILOT_PORTAL',
              submittedAt: new Date(),
            },
          })
        : await tx.application.create({
            data: {
              userId,
              profileId: profile.id,
              jobId,
              resumeId: resume?.id ?? null,
              status: 'APPLIED',
              applicationUrl: job.applicationUrl,
              sourcePlatform: 'APPLYPILOT_PORTAL',
              submittedAt: new Date(),
            },
          });

      if (submittedAnswers.length > 0) {
        await tx.applicationAnswer.deleteMany({
          where: { applicationId: app.id },
        });
        await tx.applicationAnswer.createMany({
          data: submittedAnswers
            .filter((a) => a.answer.trim().length > 0)
            .map((a) => ({
              applicationId: app.id,
              question: a.question,
              questionType: a.questionType,
              answer: a.answer.trim(),
              generatedByAi: false,
              userApproved: true,
            })),
        });
      }

      await tx.applicationEvent.create({
        data: {
          applicationId: app.id,
          eventType: 'APPLIED_ON_PLATFORM',
          eventData: {
            profileId: profile.id,
            resumeId: resume?.id ?? null,
            customAnswersCount: submittedAnswers.filter((a) => a.answer.trim()).length,
          },
        },
      });

      await tx.job.update({
        where: { id: jobId },
        data: { communityFillCount: { increment: 1 }, lastFilledAt: new Date() },
      });

      if (job.recruiterUserId) {
        await tx.notification.create({
          data: {
            userId: job.recruiterUserId,
            type: 'NEW_PLATFORM_APPLICANT',
            title: `New Applicant for ${job.title}`,
            message: `${profile.fullName} (${profile.email || 'candidate'}) applied on ApplyJobs.`,
          },
        });
      }

      return { applied: true, application: app };
    });
  }
}

@ApiTags('Jobs')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Get()
  list(
    @Query('q') q?: string,
    @Query('location') location?: string,
    @Query('sourceType') sourceType?: string,
    @Query('atsPlatform') atsPlatform?: string,
    @Query('workMode') workMode?: string,
    @Query('employmentType') employmentType?: string,
    @Query('jobTypes') jobTypes?: string,
    @Query('experience') experience?: string,
    @Query('closingWindow') closingWindow?: string,
    @Query('feed') feed?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.jobsService.list({
      q,
      location,
      sourceType,
      atsPlatform,
      workMode,
      employmentType,
      jobTypes,
      experience: experience !== undefined && experience !== '' && Number.isFinite(Number(experience)) ? Number(experience) : undefined,
      closingWindow,
      feed,
      sort,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });
  }

  @Get('board')
  board(
    @Query('q') q?: string,
    @Query('location') location?: string,
    @Query('sourceType') sourceType?: string,
    @Query('atsPlatform') atsPlatform?: string,
    @Query('workMode') workMode?: string,
    @Query('employmentType') employmentType?: string,
    @Query('jobTypes') jobTypes?: string,
    @Query('experience') experience?: string,
    @Query('closingWindow') closingWindow?: string,
    @Query('feed') feed?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.jobsService.getBoard({
      q,
      location,
      sourceType,
      atsPlatform,
      workMode,
      employmentType,
      jobTypes,
      experience: experience !== undefined && experience !== '' && Number.isFinite(Number(experience)) ? Number(experience) : undefined,
      closingWindow,
      feed,
      sort,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 24,
    });
  }

  @Post('record-extension-fill')
  recordExtensionFill(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(recordExtensionFillSchema))
    body: {
      jobId?: string;
      url: string;
      title?: string;
      companyName?: string;
      description?: string;
      location?: string | null;
      employmentType?: string | null;
      workMode?: string | null;
      atsPlatform?: string | null;
      expiresAt?: string | null;
      filledCount?: number;
    },
  ) {
    return this.jobsService.recordExtensionFill({
      ...body,
      actorUserId: user.userId,
      actorRole: user.role,
    });
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createJobSchema))
    body: Omit<JobDetails, 'sourcePlatform'> & { sourcePlatform?: JobSourceType },
  ) {
    return this.jobsService.upsertNormalizedJob(
      {
        ...body,
        sourcePlatform: (body.sourcePlatform ?? 'MANUAL') as JobDetails['sourcePlatform'],
      },
      { actorUserId: user.userId, actorRole: user.role },
    );
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobsService.getById(id, user.userId, user.role);
  }

  @Post('search')
  search(
    @Body(new ZodValidationPipe(jobSearchSchema))
    body: {
      q?: string;
      location?: string;
      sourceType?: string;
      atsPlatform?: string;
      workMode?: string;
      employmentType?: string;
      jobTypes?: string;
      experience?: number;
      closingWindow?: string;
      feed?: string;
      sort?: string;
      page?: number;
      limit?: number;
    },
  ) {
    return this.jobsService.list(body);
  }

  @Post('import-url')
  importUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(importJobUrlSchema)) body: { url: string },
  ) {
    return this.jobsService.importUrl(body.url, { actorUserId: user.userId, actorRole: user.role });
  }

  @Post(':id/apply-on-platform')
  applyOnPlatform(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(applyOnPlatformSchema))
    body?: {
      answers?: Array<{
        questionId: string;
        question: string;
        questionType: string;
        answer: string;
      }>;
      resumeId?: string;
    },
  ) {
    return this.jobsService.applyOnPlatform(user.userId, id, body);
  }

  @UseGuards(AdminGuard)
  @Post('sync')
  sync(
    @Body(new ZodValidationPipe(syncJobsSchema))
    body: { sourceType: 'GREENHOUSE' | 'LEVER' | 'ASHBY'; boardToken: string; companyName?: string },
  ) {
    return this.jobsService.syncBoard(body.sourceType, body.boardToken, body.companyName);
  }
}

@Module({
  imports: [JobSourcesModule],
  controllers: [JobsController],
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}
