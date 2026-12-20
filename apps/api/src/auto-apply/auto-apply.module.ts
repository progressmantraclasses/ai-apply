import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AutoApplyQueueStatus, AutoApplyResumeMode, Prisma } from '@prisma/client';
import type { ATSPlatform } from '@applypilot/shared-types';
import { FREE_DAILY_TAILOR_LIMIT, FREE_PER_JOB_TAILOR_REGEN_LIMIT } from '@applypilot/config';
import {
  enqueueAutoApplySchema,
  prepareAutoApplySchema,
  recordAutoApplyResultSchema,
  updateAutoApplyItemSchema,
} from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { JobsModule, JobsService, inferAtsPlatformFromUrl } from '../jobs/jobs.module';
import { PrismaService } from '../prisma/prisma.module';
import { ProfilesModule, ProfilesService } from '../profiles/profiles.module';
import { ResumesModule, ResumesService } from '../resumes/resumes.module';

@Injectable()
export class AutoApplyService {
  private readonly logger = new Logger(AutoApplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly resumes: ResumesService,
    private readonly profiles: ProfilesService,
  ) {}

  async listQueue(userId: string) {
    const [items, quota] = await Promise.all([
      this.prisma.autoApplyQueueItem.findMany({
        where: { userId },
        include: {
          job: { include: { source: true } },
          profile: { select: { id: true, fullName: true, email: true } },
          resume: true,
        },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),
      this.resumes.getTailorQuota(userId),
    ]);

    const tailoredIds = Array.from(
      new Set(items.map((i) => i.tailoredResumeId).filter((v): v is string => Boolean(v))),
    );
    const tailoredList = tailoredIds.length
      ? await this.prisma.resume.findMany({ where: { userId, id: { in: tailoredIds } } })
      : [];
    const tailoredMap = new Map(tailoredList.map((r) => [r.id, r]));

    const enriched = items.map((item) => ({
      ...item,
      tailoredResume: item.tailoredResumeId ? tailoredMap.get(item.tailoredResumeId) ?? null : null,
    }));

    const stats = {
      total: enriched.length,
      queued: enriched.filter((i) => i.status === 'QUEUED').length,
      running: enriched.filter((i) => i.status === 'RUNNING').length,
      filled: enriched.filter((i) => i.status === 'FILLED').length,
      needsUser: enriched.filter((i) => i.status === 'NEEDS_USER').length,
      applied: enriched.filter((i) => i.status === 'APPLIED').length,
      failed: enriched.filter((i) => i.status === 'FAILED').length,
      skipped: enriched.filter((i) => i.status === 'SKIPPED').length,
    };

    return { items: enriched, quota, stats };
  }

  private async importUrlSafe(url: string) {
    const cleanUrl = url.trim();
    try {
      return await this.jobs.importUrl(cleanUrl);
    } catch {
      let host = 'Company';
      try {
        host = new URL(cleanUrl).hostname.replace(/^www\./i, '');
      } catch {
        // ignore URL parse error; Zod already validated url
      }
      const platform = inferAtsPlatformFromUrl(cleanUrl) as ATSPlatform;
      const sourcePlatform =
        platform === 'GREENHOUSE' ||
        platform === 'LEVER' ||
        platform === 'ASHBY' ||
        platform === 'WORKDAY' ||
        platform === 'LINKEDIN'
          ? platform
          : 'MANUAL';

      return this.jobs.upsertNormalizedJob({
        externalJobId: `queue:${cleanUrl.slice(0, 180)}`,
        companyName: host,
        title: `Application at ${host}`,
        description: `Queued from URL: ${cleanUrl}`,
        applicationUrl: cleanUrl,
        sourcePlatform,
        atsPlatform: platform,
      });
    }
  }

  async enqueue(
    userId: string,
    dto: {
      jobIds?: string[];
      urls?: string[];
      profileId?: string | null;
      resumeMode: 'DEFAULT' | 'SELECTED' | 'TAILORED';
      resumeId?: string | null;
    },
  ) {
    if (dto.profileId) {
      const profile = await this.prisma.candidateProfile.findFirst({
        where: { id: dto.profileId, userId },
        select: { id: true },
      });
      if (!profile) throw new BadRequestException('Invalid profileId');
    }
    if (dto.resumeId) {
      const resume = await this.prisma.resume.findFirst({
        where: { id: dto.resumeId, userId },
        select: { id: true },
      });
      if (!resume) throw new BadRequestException('Invalid resumeId');
    }

    const targetJobIds = new Set<string>(dto.jobIds ?? []);
    if (targetJobIds.size > 0) {
      const foundJobs = await this.prisma.job.findMany({
        where: { id: { in: Array.from(targetJobIds) } },
        select: { id: true },
      });
      const validIds = new Set(foundJobs.map((j) => j.id));
      for (const id of targetJobIds) {
        if (!validIds.has(id)) targetJobIds.delete(id);
      }
    }

    for (const url of dto.urls ?? []) {
      const job = await this.importUrlSafe(url);
      targetJobIds.add(job.id);
    }

    if (targetJobIds.size === 0) {
      throw new BadRequestException('Select at least one valid job or paste a job URL');
    }

    const maxRow = await this.prisma.autoApplyQueueItem.aggregate({
      where: { userId },
      _max: { position: true },
    });
    let nextPos = (maxRow._max.position ?? 0) + 1;

    const effectiveMode: AutoApplyResumeMode =
      dto.resumeMode === 'SELECTED' && !dto.resumeId ? 'DEFAULT' : (dto.resumeMode as AutoApplyResumeMode);

    const added: string[] = [];
    for (const jobId of targetJobIds) {
      const item = await this.prisma.autoApplyQueueItem.upsert({
        where: { userId_jobId: { userId, jobId } },
        update: {
          profileId: dto.profileId ?? undefined,
          resumeMode: effectiveMode,
          resumeId: dto.resumeId ?? null,
          status: 'QUEUED',
          errorMessage: null,
          usedNormalFallback: false,
          upgradeSuggested: false,
          completedAt: null,
        },
        create: {
          userId,
          jobId,
          profileId: dto.profileId ?? null,
          resumeMode: effectiveMode,
          resumeId: dto.resumeId ?? null,
          status: 'QUEUED',
          position: nextPos++,
        },
      });
      added.push(item.id);
    }

    const list = await this.listQueue(userId);
    return {
      addedCount: added.length,
      ...list,
    };
  }

  async updateItem(
    userId: string,
    id: string,
    dto: {
      profileId?: string | null;
      resumeMode?: 'DEFAULT' | 'SELECTED' | 'TAILORED';
      resumeId?: string | null;
      status?: AutoApplyQueueStatus;
    },
  ) {
    const existing = await this.prisma.autoApplyQueueItem.findFirst({ where: { id, userId } });
    if (!existing) throw new NotFoundException('Queue item not found');

    if (dto.profileId) {
      const p = await this.prisma.candidateProfile.findFirst({
        where: { id: dto.profileId, userId },
        select: { id: true },
      });
      if (!p) throw new BadRequestException('Invalid profileId');
    }
    if (dto.resumeId) {
      const r = await this.prisma.resume.findFirst({
        where: { id: dto.resumeId, userId },
        select: { id: true },
      });
      if (!r) throw new BadRequestException('Invalid resumeId');
    }

    return this.prisma.autoApplyQueueItem.update({
      where: { id },
      data: {
        ...(dto.profileId !== undefined ? { profileId: dto.profileId } : {}),
        ...(dto.resumeMode !== undefined ? { resumeMode: dto.resumeMode as AutoApplyResumeMode } : {}),
        ...(dto.resumeId !== undefined ? { resumeId: dto.resumeId } : {}),
        ...(dto.status !== undefined
          ? {
              status: dto.status,
              ...(dto.status === 'QUEUED' ? { errorMessage: null, completedAt: null } : {}),
            }
          : {}),
      },
      include: {
        job: { include: { source: true } },
        profile: { select: { id: true, fullName: true, email: true } },
        resume: true,
      },
    });
  }

  async removeItem(userId: string, id: string) {
    const existing = await this.prisma.autoApplyQueueItem.findFirst({ where: { id, userId } });
    if (!existing) throw new NotFoundException('Queue item not found');
    await this.prisma.autoApplyQueueItem.delete({ where: { id } });
    return { deleted: true };
  }

  async clearQueue(userId: string, scope: 'completed' | 'all' = 'completed') {
    if (scope === 'all') {
      const res = await this.prisma.autoApplyQueueItem.deleteMany({ where: { userId } });
      return { deletedCount: res.count };
    }
    const res = await this.prisma.autoApplyQueueItem.deleteMany({
      where: {
        userId,
        status: { in: ['FILLED', 'APPLIED', 'SKIPPED', 'FAILED'] },
      },
    });
    return { deletedCount: res.count };
  }

  async prepareItem(
    userId: string,
    id: string,
    dto: { fallbackToNormal?: boolean; resumeModeOverride?: 'DEFAULT' | 'SELECTED' | 'TAILORED' },
  ) {
    const item = await this.prisma.autoApplyQueueItem.findFirst({
      where: { id, userId },
      include: { job: { include: { source: true } } },
    });
    if (!item) throw new NotFoundException('Queue item not found');

    const fallbackToNormal = dto.fallbackToNormal ?? true;
    const allProfiles = await this.profiles.list(userId);
    const profile =
      (item.profileId ? allProfiles.find((p) => p.id === item.profileId) : null) ??
      allProfiles.find((p) => p.isDefault) ??
      allProfiles[0] ??
      null;

    if (!profile) {
      await this.prisma.autoApplyQueueItem.update({
        where: { id: item.id },
        data: {
          status: 'FAILED',
          errorMessage: 'Create a Candidate Profile before running Auto-Apply.',
          completedAt: new Date(),
        },
      });
      throw new BadRequestException('Create a Candidate Profile first before running Auto-Apply.');
    }

    const userResumes = await this.prisma.resume.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });

    const selectedResume = item.resumeId
      ? userResumes.find((r) => r.id === item.resumeId) ?? null
      : null;
    const defaultOriginalResume =
      userResumes.find((r) => r.isDefault && r.kind === 'ORIGINAL') ??
      userResumes.find((r) => r.isDefault) ??
      userResumes.find((r) => r.kind === 'ORIGINAL') ??
      userResumes[0] ??
      null;

    const resumeMode = (dto.resumeModeOverride ?? item.resumeMode) as AutoApplyResumeMode;
    let effectiveResume: (typeof userResumes)[number] | null =
      selectedResume ?? defaultOriginalResume;
    let tailoredResumeId = item.tailoredResumeId;
    let usedNormalFallback = false;
    let upgradeSuggested = false;
    let upgradeRequired = false;
    const warnings: string[] = [];

    if (resumeMode === 'SELECTED') {
      effectiveResume = selectedResume ?? defaultOriginalResume;
    } else if (resumeMode === 'DEFAULT') {
      effectiveResume = defaultOriginalResume;
    } else if (resumeMode === 'TAILORED') {
      const existingTailored = tailoredResumeId
        ? userResumes.find((r) => r.id === tailoredResumeId) ?? null
        : userResumes.find((r) => r.kind === 'TAILORED' && r.jobId === item.jobId) ?? null;

      if (existingTailored) {
        effectiveResume = existingTailored;
        tailoredResumeId = existingTailored.id;
      } else {
        let baseResume =
          (selectedResume?.parentResumeId
            ? userResumes.find((r) => r.id === selectedResume.parentResumeId) ?? null
            : selectedResume) ?? defaultOriginalResume;

        if (!baseResume) {
          if (fallbackToNormal) {
            effectiveResume = null;
            usedNormalFallback = true;
            warnings.push('No base resume uploaded — autofilling with profile data only.');
          } else {
            throw new BadRequestException('Upload a resume before tailoring for jobs.');
          }
        } else {
          const quota = await this.resumes.getTailorQuota(userId, item.jobId);
          if (!quota.isUnlimited && !quota.canTailorForThisJob && quota.upgradeRequired) {
            upgradeSuggested = true;
            if (fallbackToNormal) {
              effectiveResume = baseResume;
              usedNormalFallback = true;
              warnings.push(
                quota.jobRegenLimitReached
                  ? `Reached all ${FREE_PER_JOB_TAILOR_REGEN_LIMIT} free regenerations for this job on ${quota.planCode} plan — using normal resume (${baseResume.fileName}). Upgrade to Pro/Max for unlimited tailoring.`
                  : `Daily free limit of ${FREE_DAILY_TAILOR_LIMIT} tailored job reached on ${quota.planCode} plan — using normal resume (${baseResume.fileName}). Upgrade to Pro/Max for unlimited tailored resumes.`,
              );
            } else {
              upgradeRequired = true;
              const updatedBlocked = await this.prisma.autoApplyQueueItem.update({
                where: { id: item.id },
                data: {
                  status: 'NEEDS_USER',
                  upgradeSuggested: true,
                  errorMessage: quota.jobRegenLimitReached
                    ? `Reached all ${FREE_PER_JOB_TAILOR_REGEN_LIMIT} free regenerations for this job. Upgrade to Pro/Max or enable Normal Resume fallback.`
                    : `Daily free limit of ${FREE_DAILY_TAILOR_LIMIT} tailored job reached. Upgrade to Pro/Max or enable Normal Resume fallback.`,
                  warnings: warnings as Prisma.InputJsonValue,
                  completedAt: new Date(),
                },
                include: { job: true },
              });
              return {
                item: updatedBlocked,
                profile,
                resume: null,
                quota,
                usedNormalFallback: false,
                upgradeSuggested: true,
                upgradeRequired: true,
                warnings: [updatedBlocked.errorMessage ?? 'Daily tailored resume limit reached'],
              };
            }
          } else {
            if (baseResume.parseStatus !== 'COMPLETED') {
              try {
                baseResume = await this.resumes.parseResume(userId, baseResume.id);
              } catch (err) {
                this.logger.warn(`Auto-parse failed during queue prepare: ${err instanceof Error ? err.message : String(err)}`);
              }
            }
            try {
              const tailored = await this.resumes.tailor(userId, baseResume.id, item.jobId);
              effectiveResume = tailored.resume;
              tailoredResumeId = tailored.resume.id;
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Tailoring failed';
              if (fallbackToNormal) {
                effectiveResume = baseResume;
                usedNormalFallback = true;
                warnings.push(`Could not tailor resume (${msg}) — falling back to normal resume.`);
              } else {
                throw err;
              }
            }
          }
        }
      }
    }

    const [updated, latestQuota] = await Promise.all([
      this.prisma.autoApplyQueueItem.update({
        where: { id: item.id },
        data: {
          profileId: profile.id,
          tailoredResumeId,
          status: 'RUNNING',
          startedAt: new Date(),
          errorMessage: null,
          usedNormalFallback,
          upgradeSuggested,
          warnings: warnings.length > 0 ? (warnings as Prisma.InputJsonValue) : Prisma.JsonNull,
        },
        include: {
          job: { include: { source: true } },
        },
      }),
      this.resumes.getTailorQuota(userId),
    ]);

    return {
      item: updated,
      profile,
      resume: effectiveResume,
      quota: latestQuota,
      usedNormalFallback,
      upgradeSuggested,
      upgradeRequired,
      warnings,
      isInternalPortalJob: item.job.applicationMode === 'OUR_PLATFORM',
    };
  }

  async recordResult(
    userId: string,
    id: string,
    dto: {
      status: 'FILLED' | 'NEEDS_USER' | 'APPLIED' | 'FAILED' | 'SKIPPED';
      filledCount: number;
      totalFields: number;
      missingFields?: string[];
      warnings?: string[];
      tabUrl?: string | null;
      errorMessage?: string | null;
      tailoredResumeId?: string | null;
      usedNormalFallback?: boolean;
      upgradeSuggested?: boolean;
    },
  ) {
    const item = await this.prisma.autoApplyQueueItem.findFirst({
      where: { id, userId },
      include: { job: true },
    });
    if (!item) throw new NotFoundException('Queue item not found');

    if (dto.tailoredResumeId) {
      const ownedTailored = await this.prisma.resume.findFirst({
        where: { id: dto.tailoredResumeId, userId },
        select: { id: true },
      });
      if (!ownedTailored) {
        throw new BadRequestException('Invalid tailoredResumeId');
      }
    }

    const effectiveTailoredId = dto.tailoredResumeId ?? item.tailoredResumeId ?? null;
    const effectiveResumeId = effectiveTailoredId ?? item.resumeId ?? null;
    const mergedWarnings = dto.warnings ?? (Array.isArray(item.warnings) ? (item.warnings as string[]) : []);

    const updated = await this.prisma.autoApplyQueueItem.update({
      where: { id: item.id },
      data: {
        status: dto.status as AutoApplyQueueStatus,
        filledCount: dto.filledCount,
        totalFields: dto.totalFields,
        missingFields: dto.missingFields ? (dto.missingFields as Prisma.InputJsonValue) : Prisma.JsonNull,
        warnings: mergedWarnings.length > 0 ? (mergedWarnings as Prisma.InputJsonValue) : Prisma.JsonNull,
        tabUrl: dto.tabUrl ?? item.tabUrl,
        errorMessage: dto.errorMessage ?? null,
        tailoredResumeId: effectiveTailoredId,
        usedNormalFallback: dto.usedNormalFallback ?? item.usedNormalFallback,
        upgradeSuggested: dto.upgradeSuggested ?? item.upgradeSuggested,
        completedAt: new Date(),
      },
      include: {
        job: { include: { source: true } },
        profile: { select: { id: true, fullName: true, email: true } },
        resume: true,
      },
    });

    if ((dto.filledCount > 0 || dto.status === 'APPLIED') && item.profileId) {
      const appStatus = dto.status === 'APPLIED' ? 'APPLIED' : 'AWAITING_APPROVAL';
      const existingApp = await this.prisma.application.findFirst({
        where: { userId, jobId: item.jobId },
      });
      if (existingApp) {
        await this.prisma.application.update({
          where: { id: existingApp.id },
          data: {
            resumeId: effectiveResumeId ?? existingApp.resumeId,
            status: dto.status === 'APPLIED' ? 'APPLIED' : existingApp.status,
            submittedAt: dto.status === 'APPLIED' ? new Date() : existingApp.submittedAt,
          },
        });
      } else {
        await this.prisma.application.create({
          data: {
            userId,
            profileId: item.profileId,
            jobId: item.jobId,
            resumeId: effectiveResumeId,
            status: appStatus,
            applicationUrl: dto.tabUrl || item.job.applicationUrl,
            sourcePlatform: item.job.atsPlatform || 'UNKNOWN',
            submittedAt: dto.status === 'APPLIED' ? new Date() : null,
            events: {
              create: {
                eventType: dto.status === 'APPLIED' ? 'BATCH_AUTO_APPLIED' : 'BATCH_BROWSER_FILLED',
                eventData: {
                  filledCount: dto.filledCount,
                  totalFields: dto.totalFields,
                  tailoredResumeId: effectiveTailoredId,
                },
              },
            },
          },
        });
      }
    }

    if (dto.filledCount > 0) {
      await this.jobs
        .recordExtensionFill({
          jobId: item.jobId,
          url: dto.tabUrl || item.job.applicationUrl,
          title: item.job.title,
          companyName: item.job.companyName,
          description: item.job.description,
          atsPlatform: item.job.atsPlatform,
          filledCount: dto.filledCount,
        })
        .catch(() => undefined);
    }

      const upgraded = {
        ...updated,
        tailoredResume: effectiveTailoredId
          ? await this.prisma.resume.findFirst({ where: { id: effectiveTailoredId, userId } })
          : null,
      };
      return upgraded;
    }

  async applyInternalItem(userId: string, id: string) {
    const item = await this.prisma.autoApplyQueueItem.findFirst({
      where: { id, userId },
      include: { job: true },
    });
    if (!item) throw new NotFoundException('Queue item not found');
    const resumeId = item.tailoredResumeId ?? item.resumeId ?? undefined;
    try {
      await this.jobs.applyOnPlatform(userId, item.jobId, { resumeId });
      return this.recordResult(userId, id, {
        status: 'APPLIED',
        filledCount: 1,
        totalFields: 1,
        tabUrl: item.job.applicationUrl,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Needs manual input on ApplyJobs job board';
      return this.recordResult(userId, id, {
        status: 'NEEDS_USER',
        filledCount: 0,
        totalFields: 1,
        errorMessage: msg,
        tabUrl: '/job-board',
      });
    }
  }
}

@ApiTags('auto-apply')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('auto-apply')
export class AutoApplyController {
  constructor(private readonly autoApplyService: AutoApplyService) {}

  @Get('queue')
  listQueue(@CurrentUser() user: AuthenticatedUser) {
    return this.autoApplyService.listQueue(user.userId);
  }

  @Post('queue')
  enqueue(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(enqueueAutoApplySchema))
    body: {
      jobIds?: string[];
      urls?: string[];
      profileId?: string | null;
      resumeMode: 'DEFAULT' | 'SELECTED' | 'TAILORED';
      resumeId?: string | null;
    },
  ) {
    return this.autoApplyService.enqueue(user.userId, body);
  }

  @Patch('queue/:id')
  updateItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateAutoApplyItemSchema))
    body: {
      profileId?: string | null;
      resumeMode?: 'DEFAULT' | 'SELECTED' | 'TAILORED';
      resumeId?: string | null;
      status?: AutoApplyQueueStatus;
    },
  ) {
    return this.autoApplyService.updateItem(user.userId, id, body);
  }

  @Delete('queue/:id')
  removeItem(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.autoApplyService.removeItem(user.userId, id);
  }

  @Post('queue/clear')
  clearQueue(
    @CurrentUser() user: AuthenticatedUser,
    @Query('scope') scope?: 'completed' | 'all',
  ) {
    return this.autoApplyService.clearQueue(user.userId, scope === 'all' ? 'all' : 'completed');
  }

  @Post('queue/:id/prepare')
  prepareItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(prepareAutoApplySchema))
    body: { fallbackToNormal?: boolean; resumeModeOverride?: 'DEFAULT' | 'SELECTED' | 'TAILORED' },
  ) {
    return this.autoApplyService.prepareItem(user.userId, id, body);
  }

  @Post('queue/:id/apply-internal')
  applyInternal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.autoApplyService.applyInternalItem(user.userId, id);
  }

  @Patch('queue/:id/result')
  recordResult(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordAutoApplyResultSchema))
    body: {
      status: 'FILLED' | 'NEEDS_USER' | 'APPLIED' | 'FAILED' | 'SKIPPED';
      filledCount: number;
      totalFields: number;
      missingFields?: string[];
      warnings?: string[];
      tabUrl?: string | null;
      errorMessage?: string | null;
      tailoredResumeId?: string | null;
      usedNormalFallback?: boolean;
      upgradeSuggested?: boolean;
    },
  ) {
    return this.autoApplyService.recordResult(user.userId, id, body);
  }
}

@Module({
  imports: [JobsModule, ResumesModule, ProfilesModule],
  controllers: [AutoApplyController],
  providers: [AutoApplyService],
  exports: [AutoApplyService],
})
export class AutoApplyModule {}
