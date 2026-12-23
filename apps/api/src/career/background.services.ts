import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AutoApplyService } from '../auto-apply/auto-apply.module';
import { CacheService } from '../common/cache.module';
import { safeFetch } from '../common/security';
import { JobsService } from '../jobs/jobs.module';
import { buildJobFilterWhere } from '../jobs/job-filter';
import { MatchingService } from '../matching/matching.module';
import { PrismaService } from '../prisma/prisma.module';
import { pacingPlan, ruleAccepts } from './auto-rules';
import { CareerService, locationInCities } from './career.service';
import { classifyLink } from './link-health';

/* ------------------------------ saved searches ----------------------------- */

export const searchFiltersSchema = z.object({
  query: z.string().trim().max(120).optional(),
  types: z.array(z.enum(['INTERNSHIP', 'FRESHER', 'FULL_TIME'])).max(3).optional(),
  experience: z.number().min(0).max(40).optional().nullable(),
  locations: z.array(z.string().trim().max(60)).max(10).optional(),
  minMatch: z.number().int().min(0).max(100).optional(),
});
export const savedSearchSchema = z.object({ name: z.string().trim().min(1).max(80), filters: searchFiltersSchema, isActive: z.boolean().optional() });
type SearchFilters = z.infer<typeof searchFiltersSchema>;

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly matching: MatchingService,
  ) {}

  list(userId: string) {
    return this.prisma.savedSearch.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  }

  async create(userId: string, dto: z.infer<typeof savedSearchSchema>) {
    if ((await this.prisma.savedSearch.count({ where: { userId } })) >= 10) throw new BadRequestException('You can keep up to 10 job alerts.');
    return this.prisma.savedSearch.create({
      data: { userId, name: dto.name, filters: dto.filters as Prisma.InputJsonValue, isActive: dto.isActive ?? true, lastCheckedAt: new Date() },
    });
  }

  async update(userId: string, id: string, dto: Partial<z.infer<typeof savedSearchSchema>>) {
    if (!(await this.prisma.savedSearch.findFirst({ where: { id, userId } }))) throw new NotFoundException('Alert not found');
    return this.prisma.savedSearch.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name } : {}),
        ...(dto.filters ? { filters: dto.filters as Prisma.InputJsonValue } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async remove(userId: string, id: string) {
    await this.prisma.savedSearch.deleteMany({ where: { id, userId } });
    return { removed: true };
  }

  /** Finds jobs added since the last check that fit the alert and score well for this user. Creates one in-app notification. */
  async runOne(searchId: string): Promise<number> {
    const search = await this.prisma.savedSearch.findUnique({ where: { id: searchId } });
    if (!search || !search.isActive) return 0;
    const f = search.filters as SearchFilters;
    const since = search.lastCheckedAt ?? new Date(Date.now() - 86_400_000);
    const now = new Date();
    await this.prisma.savedSearch.update({ where: { id: search.id }, data: { lastCheckedAt: now } });
    const candidate = await this.matching.loadCandidate(search.userId);
    if (!candidate) return 0;

    const where: Prisma.JobWhereInput[] = [
      { isBoardActive: true, approvalStatus: 'APPROVED', createdAt: { gt: since } },
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      { OR: [{ linkStatus: null }, { linkStatus: { not: 'DEAD' } }] },
      ...buildJobFilterWhere({ types: f.types ?? [], experience: f.experience ?? null }),
      ...(f.query ? [{ OR: [{ title: { contains: f.query, mode: 'insensitive' as const } }, { companyName: { contains: f.query, mode: 'insensitive' as const } }] }] : []),
    ];
    const jobs = await this.prisma.job.findMany({ where: { AND: where }, orderBy: { createdAt: 'desc' }, take: 120 });
    const minMatch = f.minMatch ?? 60;
    const prepared = this.matching.prepare(candidate);
    const hits = jobs
      .filter((j) => !f.locations?.length || locationInCities(j.location, f.locations))
      .map((j) => ({ job: j, score: this.matching.scoreForCandidate(candidate, j, prepared) }))
      .filter((x) => !x.score.excludedReason && x.score.matchScore >= minMatch)
      .sort((a, b) => b.score.matchScore - a.score.matchScore)
      .slice(0, 10);
    if (!hits.length) return 0;

    await this.prisma.notification.create({
      data: {
        userId: search.userId,
        type: 'JOB_ALERT',
        title: `${hits.length} new job${hits.length === 1 ? '' : 's'} for "${search.name}"`,
        message: hits.slice(0, 3).map((h) => `${h.job.title} at ${h.job.companyName} (${h.score.matchScore}%)`).join('\n'),
        metadata: { searchId: search.id, jobIds: hits.map((h) => h.job.id) } as Prisma.InputJsonValue,
      },
    });
    await this.prisma.savedSearch.update({ where: { id: search.id }, data: { lastNotifiedAt: now } });
    return hits.length;
  }

  async runAll(limit = 200): Promise<number> {
    const searches = await this.prisma.savedSearch.findMany({ where: { isActive: true }, orderBy: { lastCheckedAt: 'asc' }, take: limit, select: { id: true } });
    let total = 0;
    for (const s of searches) {
      try {
        total += await this.runOne(s.id);
      } catch (err) {
        this.logger.warn(`Alert ${s.id} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return total;
  }
}

/* ------------------------------ auto-apply rules --------------------------- */

export const ruleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  isActive: z.boolean().optional(),
  minMatchScore: z.number().int().min(50).max(100).default(80),
  jobTypes: z.array(z.enum(['INTERNSHIP', 'FRESHER', 'FULL_TIME'])).max(3).optional(),
  locations: z.array(z.string().trim().max(60)).max(10).optional(),
  minStipend: z.number().int().min(0).max(1_000_000).optional().nullable(),
  minSalary: z.number().int().min(0).max(100_000_000).optional().nullable(),
  maxPerDay: z.number().int().min(1).max(30).default(10),
});

@Injectable()
export class AutoRulesService {
  private readonly logger = new Logger(AutoRulesService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly matching: MatchingService,
    private readonly autoApply: AutoApplyService,
    private readonly career: CareerService,
  ) {}

  list(userId: string) {
    return this.prisma.autoApplyRule.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  }

  async create(userId: string, dto: z.infer<typeof ruleSchema>) {
    if ((await this.prisma.autoApplyRule.count({ where: { userId } })) >= 5) throw new BadRequestException('You can keep up to 5 rules.');
    return this.prisma.autoApplyRule.create({
      data: {
        userId,
        name: dto.name,
        isActive: dto.isActive ?? true,
        minMatchScore: dto.minMatchScore,
        jobTypes: (dto.jobTypes ?? []) as Prisma.InputJsonValue,
        locations: (dto.locations ?? []) as Prisma.InputJsonValue,
        minStipend: dto.minStipend ?? null,
        minSalary: dto.minSalary ?? null,
        maxPerDay: dto.maxPerDay,
      },
    });
  }

  async update(userId: string, id: string, dto: Partial<z.infer<typeof ruleSchema>>) {
    if (!(await this.prisma.autoApplyRule.findFirst({ where: { id, userId } }))) throw new NotFoundException('Rule not found');
    return this.prisma.autoApplyRule.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.minMatchScore !== undefined ? { minMatchScore: dto.minMatchScore } : {}),
        ...(dto.jobTypes ? { jobTypes: dto.jobTypes as Prisma.InputJsonValue } : {}),
        ...(dto.locations ? { locations: dto.locations as Prisma.InputJsonValue } : {}),
        ...(dto.minStipend !== undefined ? { minStipend: dto.minStipend } : {}),
        ...(dto.minSalary !== undefined ? { minSalary: dto.minSalary } : {}),
        ...(dto.maxPerDay !== undefined ? { maxPerDay: dto.maxPerDay } : {}),
      },
    });
  }

  async remove(userId: string, id: string) {
    await this.prisma.autoApplyRule.deleteMany({ where: { id, userId } });
    return { removed: true };
  }

  private async queuedToday(userId: string): Promise<number> {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return this.prisma.autoApplyQueueItem.count({ where: { userId, createdAt: { gte: start } } });
  }

  /** How many more applications can go out today, and how fast the extension should pace them. */
  async pacing(userId: string) {
    const rules = await this.prisma.autoApplyRule.findMany({ where: { userId, isActive: true } });
    const cap = rules.length ? Math.max(...rules.map((r) => r.maxPerDay)) : 15;
    const used = await this.queuedToday(userId);
    return { dailyCap: cap, usedToday: used, ...pacingPlan(cap - used) };
  }

  /** Queues jobs that satisfy an active rule. The user still reviews and submits in the extension. */
  async runForUser(userId: string): Promise<{ queued: number; skipped: Array<{ jobId: string; why: string }> }> {
    const rules = await this.prisma.autoApplyRule.findMany({ where: { userId, isActive: true } });
    if (!rules.length) return { queued: 0, skipped: [] };
    const candidate = await this.matching.loadCandidate(userId);
    if (!candidate) return { queued: 0, skipped: [] };
    if (!(await this.prisma.resume.count({ where: { userId } }))) return { queued: 0, skipped: [{ jobId: '', why: 'Upload a resume first' }] };

    const recs = await this.matching.recommendations(userId);
    const already = new Set((await this.prisma.autoApplyQueueItem.findMany({ where: { userId }, select: { jobId: true } })).map((q) => q.jobId));
    let room = Math.max(...rules.map((r) => r.maxPerDay)) - (await this.queuedToday(userId));
    const toQueue: string[] = [];
    const skipped: Array<{ jobId: string; why: string }> = [];

    for (const { job, match } of recs) {
      if (room <= 0) break;
      if (already.has(job.id)) continue;
      if (!rules.some((r) => ruleAccepts(r, match.matchScore, job, locationInCities).ok)) continue;
      const dup = await this.career.duplicateCheck(userId, job.id);
      if (dup.level === 'BLOCK') {
        skipped.push({ jobId: job.id, why: dup.message ?? 'Already applied' });
        continue;
      }
      const elig = await this.career.eligibility(userId, job.id);
      if (elig.verdict === 'NOT_ELIGIBLE') {
        skipped.push({ jobId: job.id, why: elig.summary });
        continue;
      }
      toQueue.push(job.id);
      room -= 1;
    }

    for (const jobId of toQueue) {
      const choice = await this.career.chooseResume(userId, jobId);
      await this.autoApply.enqueue(userId, {
        jobIds: [jobId],
        profileId: candidate.profile.id,
        resumeMode: choice.resumeId ? 'SELECTED' : 'DEFAULT',
        resumeId: choice.resumeId,
      });
    }
    if (toQueue.length) {
      await this.prisma.notification.create({
        data: {
          userId,
          type: 'AUTO_APPLY_QUEUED',
          title: `${toQueue.length} job${toQueue.length === 1 ? '' : 's'} added to your apply queue`,
          message: 'Your auto-apply rules found matches. Open the queue to review them before anything is submitted.',
          metadata: { jobIds: toQueue } as Prisma.InputJsonValue,
        },
      });
    }
    return { queued: toQueue.length, skipped };
  }

  async runAll(limit = 100): Promise<number> {
    const users = await this.prisma.autoApplyRule.findMany({ where: { isActive: true }, distinct: ['userId'], select: { userId: true }, take: limit });
    let total = 0;
    for (const u of users) {
      try {
        total += (await this.runForUser(u.userId)).queued;
      } catch (err) {
        this.logger.warn(`Rules for ${u.userId} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return total;
  }
}

/* --------------------- link health and career-page watcher ----------------- */

@Injectable()
export class JobHealthService {
  private readonly logger = new Logger(JobHealthService.name);
  constructor(private readonly prisma: PrismaService) {}

  async checkJob(jobId: string): Promise<'OK' | 'DEAD' | 'UNKNOWN'> {
    const job = await this.prisma.job.findUnique({ where: { id: jobId }, select: { id: true, applicationUrl: true } });
    if (!job) throw new NotFoundException('Job not found');
    let status: 'OK' | 'DEAD' | 'UNKNOWN' = 'UNKNOWN';
    try {
      const res = await safeFetch(
        job.applicationUrl,
        { headers: { 'user-agent': 'Mozilla/5.0 (compatible; ApplyJobsLinkCheck/1.0)' }, signal: AbortSignal.timeout(8000) },
        { maxBytes: 2_000_000 },
      );
      const body = res.status >= 200 && res.status < 300 ? (await res.text()).slice(0, 60_000) : '';
      status = classifyLink(res.status, body);
    } catch {
      status = 'UNKNOWN';
    }
    await this.prisma.job.update({
      where: { id: jobId },
      data: { linkStatus: status, linkCheckedAt: new Date(), ...(status === 'DEAD' ? { isBoardActive: false } : {}) },
    });
    return status;
  }

  /** Re-checks the least recently checked live jobs. Dead ones come off the board. */
  async runBatch(limit = 40): Promise<{ checked: number; dead: number }> {
    const jobs = await this.prisma.job.findMany({
      where: { isBoardActive: true, approvalStatus: 'APPROVED', OR: [{ linkCheckedAt: null }, { linkCheckedAt: { lt: new Date(Date.now() - 3 * 86_400_000) } }] },
      orderBy: [{ linkCheckedAt: { sort: 'asc', nulls: 'first' } }],
      take: limit,
      select: { id: true },
    });
    let dead = 0;
    for (const j of jobs) {
      try {
        if ((await this.checkJob(j.id)) === 'DEAD') dead += 1;
      } catch (err) {
        this.logger.debug(`Link check ${j.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { checked: jobs.length, dead };
  }
}

@Injectable()
export class CareerWatcherService {
  private readonly logger = new Logger(CareerWatcherService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
  ) {}

  /** Syncs the career pages that were synced longest ago and stores the new jobs. */
  async runBatch(limit = 5): Promise<{ pages: number; inserted: number }> {
    const pages = await this.prisma.careerPage.findMany({ where: { isActive: true }, orderBy: [{ lastSyncedAt: { sort: 'asc', nulls: 'first' } }], take: limit });
    let inserted = 0;
    for (const page of pages) {
      try {
        const res = await this.jobs.syncCareerPageJobs({
          url: page.url,
          companyName: page.companyName,
          platform: page.platform,
          syncGroup: page.syncGroup,
          categories: Array.isArray(page.defaultCategories) ? (page.defaultCategories as string[]) : undefined,
          keyword: page.defaultKeyword || undefined,
          location: page.defaultLocation || undefined,
          employmentType: (page.defaultEmpType as 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT' | null) || 'ALL',
          postedWithinDays: 30,
          maxJobs: 100,
        });
        inserted += res.insertedCount;
        await this.prisma.careerPage.update({
          where: { id: page.id },
          data: {
            lastTestedAt: new Date(),
            lastTestOk: res.ok,
            lastTestJobsCount: res.totalFetched,
            lastTestMessage: res.ok ? `Auto-sync: ${res.insertedCount} new` : res.error || 'Auto-sync found 0 jobs',
            lastSyncedAt: new Date(),
            lastSyncedInserted: res.insertedCount,
            lastSyncedSkipped: res.duplicateSkippedCount,
            totalSyncedCount: { increment: res.insertedCount },
          },
        });
      } catch (err) {
        this.logger.warn(`Career page ${page.companyName} failed: ${err instanceof Error ? err.message : String(err)}`);
        await this.prisma.careerPage.update({ where: { id: page.id }, data: { lastSyncedAt: new Date(), lastTestOk: false, lastTestMessage: 'Auto-sync error' } }).catch(() => undefined);
      }
    }
    return { pages: pages.length, inserted };
  }
}

/* --------------------------------- scheduler ------------------------------- */

/** Runs the background jobs on timers. Off unless ENABLE_CAREER_SCHEDULER=1; a Redis lock lets only one replica run each tick. */
@Injectable()
export class CareerScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CareerScheduler.name);
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly cache: CacheService,
    private readonly alerts: AlertsService,
    private readonly rules: AutoRulesService,
    private readonly health: JobHealthService,
    private readonly watcher: CareerWatcherService,
    private readonly prisma: PrismaService,
    private readonly career: CareerService,
  ) {}

  onModuleInit() {
    if (process.env.ENABLE_CAREER_SCHEDULER !== '1') return;
    const every = (name: string, minutes: number, fn: () => Promise<unknown>) => {
      const t = setInterval(async () => {
        if (!(await this.cache.acquire(`career-sched:${name}`, Math.max(60, minutes * 60 - 30)))) return;
        try {
          this.logger.log(`${name}: ${JSON.stringify(await fn())}`);
        } catch (err) {
          this.logger.warn(`${name} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }, minutes * 60_000);
      t.unref();
      this.timers.push(t);
    };
    every('career-watcher', Number(process.env.CAREER_WATCH_MINUTES || 60), () => this.watcher.runBatch(Number(process.env.CAREER_WATCH_BATCH || 5)));
    every('link-health', Number(process.env.LINK_CHECK_MINUTES || 30), () => this.health.runBatch(40));
    every('job-alerts', Number(process.env.ALERT_MINUTES || 30), () => this.alerts.runAll());
    every('auto-rules', Number(process.env.RULES_MINUTES || 60), () => this.rules.runAll());
    every('follow-up-reminders', 24 * 60, () => this.followUpReminders());
  }

  /** One in-app reminder per user listing applications that are a week old with no reply. */
  async followUpReminders(): Promise<number> {
    const users = await this.prisma.application.findMany({
      where: { status: 'APPLIED', createdAt: { lt: new Date(Date.now() - 7 * 86_400_000) } },
      distinct: ['userId'],
      select: { userId: true },
      take: 500,
    });
    let sent = 0;
    for (const u of users) {
      const due = await this.career.followUps(u.userId);
      if (!due.length) continue;
      await this.prisma.notification.create({
        data: {
          userId: u.userId,
          type: 'FOLLOW_UP_DUE',
          title: `${due.length} application${due.length === 1 ? ' needs' : 's need'} a follow-up`,
          message: due.slice(0, 3).map((d) => `${d.title} at ${d.companyName} (${d.daysSince} days)`).join('\n'),
        },
      });
      sent += 1;
    }
    return sent;
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
  }
}
