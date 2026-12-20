import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, type Job } from '@prisma/client';
import type { CandidatePreferences, JobMatchDto } from '@applypilot/shared-types';
import { AIModule, AIService } from '../ai/ai.module';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { z } from 'zod';
import { canUserAccessJob } from '../common/job-access';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { type JobFilter, parseJobFilterTypes } from '@applypilot/config';
import { buildJobFilterWhere } from '../jobs/job-filter';
import { PrismaService } from '../prisma/prisma.module';
import { ProfilesModule, ProfilesService } from '../profiles/profiles.module';
import { type JobLevelColumns, buildResumeGaps, dedupeKey, roleFamiliesOf, scoreJob } from './scoring';

/** Application states that mean the user has already acted on a job, so it should not be recommended again. */
const ACTED_STATUSES = ['APPLIED', 'INTERVIEW', 'ASSESSMENT', 'OFFER', 'REJECTED', 'WITHDRAWN', 'AWAITING_APPROVAL', 'READY_TO_APPLY'] as const;
const POOL_NEWEST = 250;
const POOL_ROLE_MATCH = 150;
const RESULT_LIMIT = 50;

export interface RecommendationItem {
  job: Prisma.JobGetPayload<{ include: { source: true } }>;
  match: JobMatchDto & { reasons: NonNullable<JobMatchDto['reasons']>; confidence: NonNullable<JobMatchDto['confidence']> };
}

@Injectable()
export class MatchingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profilesService: ProfilesService,
    private readonly aiService: AIService,
  ) {}

  /** Pure scoring (no database, no AI). Kept with its original signature for existing callers and tests. */
  computeTransparentScore(params: {
    candidateSkills: string[];
    candidateExperienceYears: number | null;
    candidateLocation: string | null;
    candidateDesignation?: string | null;
    preferences: CandidatePreferences | null;
    jobTitle: string;
    companyName: string;
    jobDescription: string;
    jobLocation: string | null;
    jobEmploymentType: string | null;
    jobWorkMode: string | null;
    jobLevel?: JobLevelColumns;
    salaryMin?: number | null;
    salaryMax?: number | null;
    postedAt?: Date | null;
    createdAt?: Date | null;
  }): Omit<JobMatchDto, 'jobId' | 'profileId'> & { excludedReason: string | null; scamSignals: string[]; companyType: string | null } {
    const r = scoreJob({
      candidateSkills: params.candidateSkills,
      candidateExperienceYears: params.candidateExperienceYears,
      candidateLocation: params.candidateLocation,
      candidateDesignation: params.candidateDesignation,
      preferences: params.preferences,
      job: {
        title: params.jobTitle,
        companyName: params.companyName,
        description: params.jobDescription,
        location: params.jobLocation,
        employmentType: params.jobEmploymentType,
        workMode: params.jobWorkMode,
        salaryMin: params.salaryMin,
        salaryMax: params.salaryMax,
        postedAt: params.postedAt,
        createdAt: params.createdAt,
        ...(params.jobLevel ?? {}),
      },
    });
    return { ...r, resumeGaps: buildResumeGaps(r.missingSkills) };
  }

  async loadCandidate(userId: string, profileId?: string) {
    const profiles = await this.profilesService.list(userId);
    const profile = profileId ? profiles.find((p) => p.id === profileId) : (profiles.find((p) => p.isDefault) ?? profiles[0]);
    if (!profile) return null;
    const defaultResume = await this.prisma.resume.findFirst({ where: { userId, isDefault: true } });
    const resumeSkills = (defaultResume?.parsedData as { skills?: string[] } | null)?.skills ?? [];
    const skills = Array.from(new Set([...profile.skills.map((s) => s.name), ...resumeSkills]));
    return { profile, skills };
  }

  scoreForCandidate(
    candidate: NonNullable<Awaited<ReturnType<MatchingService['loadCandidate']>>>,
    job: Job,
  ) {
    return this.computeTransparentScore({
      candidateSkills: candidate.skills,
      candidateExperienceYears: candidate.profile.experienceYears,
      candidateLocation: candidate.profile.location,
      candidateDesignation: candidate.profile.currentDesignation,
      preferences: candidate.profile.preferences as CandidatePreferences | null,
      jobTitle: job.title,
      companyName: job.companyName,
      jobDescription: job.description,
      jobLocation: job.location,
      jobEmploymentType: job.employmentType,
      jobWorkMode: job.workMode,
      jobLevel: {
        minExperience: job.minExperience,
        maxExperience: job.maxExperience,
        careerLevel: job.careerLevel,
        fresherFriendly: job.fresherFriendly,
        jobType: job.jobType,
      },
      salaryMin: job.salaryMin,
      salaryMax: job.salaryMax,
      postedAt: job.postedAt,
      createdAt: job.createdAt,
    });
  }

  /** Full analysis of one job (job card opened). This is the only path that spends an AI call, for the written summary. */
  async analyzeJobForUser(userId: string, jobId: string, profileId?: string) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!job || !canUserAccessJob(job, userId)) throw new NotFoundException('Job not found');

    const candidate = await this.loadCandidate(userId, profileId);
    if (!candidate) throw new BadRequestException('Create a candidate profile before analyzing job matches');

    const computed = this.scoreForCandidate(candidate, job);

    let explanation = computed.explanation;
    try {
      const provider = await this.aiService.getProviderForUser(userId);
      const summary = await provider.summarizeMatch({
        jobTitle: job.title,
        companyName: job.companyName,
        matchScore: computed.matchScore,
        matchedSkills: computed.matchedSkills,
        missingSkills: computed.missingSkills,
      });
      if (summary.data.explanation) explanation = summary.data.explanation;
    } catch {
      // The rule-based explanation is already good enough; an AI outage must not break the job card.
    }

    const data = {
      matchScore: computed.matchScore,
      matchedSkills: computed.matchedSkills as Prisma.InputJsonValue,
      missingSkills: computed.missingSkills as Prisma.InputJsonValue,
      scoreBreakdown: computed.scoreBreakdown as unknown as Prisma.InputJsonValue,
      explanation,
    };
    const saved = await this.prisma.jobMatch.upsert({
      where: { profileId_jobId: { profileId: candidate.profile.id, jobId: job.id } },
      update: data,
      create: { userId, profileId: candidate.profile.id, jobId: job.id, ...data },
    });

    return {
      ...saved,
      experienceCompatibility: computed.experienceCompatibility,
      locationCompatibility: computed.locationCompatibility,
      reasons: computed.reasons,
      confidence: computed.confidence,
      resumeGaps: computed.resumeGaps,
    };
  }

  /** Jobs this user should never see again: already acted on, dismissed, or marked not relevant. */
  private async excludedJobIds(userId: string): Promise<{ hide: string[]; liked: string[]; disliked: string[] }> {
    const [apps, feedback] = await Promise.all([
      this.prisma.application.findMany({ where: { userId, status: { in: [...ACTED_STATUSES] } }, select: { jobId: true } }),
      this.prisma.jobFeedback.findMany({ where: { userId }, select: { jobId: true, signal: true } }),
    ]);
    const hide = new Set(apps.map((a) => a.jobId));
    const liked: string[] = [];
    const disliked: string[] = [];
    for (const f of feedback) {
      if (f.signal === 'DISMISSED' || f.signal === 'NOT_RELEVANT') hide.add(f.jobId);
      if (f.signal === 'RELEVANT') liked.push(f.jobId);
      if (f.signal === 'NOT_RELEVANT') disliked.push(f.jobId);
    }
    return { hide: [...hide], liked, disliked };
  }

  /** Candidate pool: newest jobs plus jobs whose title looks like the candidate's target roles, so a good older job still gets scored. */
  private async candidatePool(where: Prisma.JobWhereInput[], targetRoles: string[]) {
    const base: Prisma.JobWhereInput = { AND: where };
    const orderBy: Prisma.JobOrderByWithRelationInput[] = [{ postedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }];
    const roleTerms = targetRoles.map((r) => r.trim()).filter((r) => r.length > 2).slice(0, 6);
    const [newest, byRole] = await Promise.all([
      this.prisma.job.findMany({ where: base, include: { source: true }, orderBy, take: POOL_NEWEST }),
      roleTerms.length
        ? this.prisma.job.findMany({
            where: { AND: [...where, { OR: roleTerms.map((t) => ({ title: { contains: t, mode: 'insensitive' as const } })) }] },
            include: { source: true },
            orderBy,
            take: POOL_ROLE_MATCH,
          })
        : Promise.resolve([]),
    ]);
    const seen = new Set<string>();
    return [...newest, ...byRole].filter((j) => (seen.has(j.id) ? false : (seen.add(j.id), true)));
  }

  async recommendations(userId: string, profileId?: string, filter: JobFilter = { types: [] }): Promise<RecommendationItem[]> {
    const candidate = await this.loadCandidate(userId, profileId);
    if (!candidate) return [];
    const now = new Date();
    const excluded = await this.excludedJobIds(userId);

    const where: Prisma.JobWhereInput[] = [
      { isBoardActive: true, approvalStatus: 'APPROVED' },
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      { OR: [{ linkStatus: null }, { linkStatus: { not: 'DEAD' } }] },
      ...(excluded.hide.length ? [{ id: { notIn: excluded.hide } }] : []),
      ...buildJobFilterWhere(filter),
    ];
    const prefs = candidate.profile.preferences as CandidatePreferences | null;
    const pool = await this.candidatePool(where, prefs?.targetRoles ?? []);
    if (!pool.length) return [];

    const taste = await this.tasteProfile(excluded.liked, excluded.disliked);

    const scored: RecommendationItem[] = [];
    const bestPerKey = new Map<string, number>();
    for (const job of pool) {
      const computed = this.scoreForCandidate(candidate, job);
      if (computed.excludedReason) continue;
      const adjusted = Math.max(0, Math.min(100, computed.matchScore + tasteAdjustment(taste, job)));
      const key = dedupeKey(job);
      const prev = bestPerKey.get(key);
      if (prev !== undefined && prev >= adjusted) continue;
      bestPerKey.set(key, adjusted);
      const item: RecommendationItem = {
        job,
        match: {
          jobId: job.id,
          profileId: candidate.profile.id,
          matchScore: adjusted,
          matchedSkills: computed.matchedSkills,
          missingSkills: computed.missingSkills,
          experienceCompatibility: computed.experienceCompatibility,
          locationCompatibility: computed.locationCompatibility,
          scoreBreakdown: computed.scoreBreakdown,
          explanation: computed.explanation,
          reasons: computed.reasons ?? [],
          confidence: computed.confidence ?? 'MEDIUM',
          resumeGaps: computed.resumeGaps,
        },
      };
      // A later, better copy of the same posting replaces the earlier one.
      const existingIdx = scored.findIndex((s) => dedupeKey(s.job) === key);
      if (existingIdx >= 0) scored[existingIdx] = item;
      else scored.push(item);
    }

    scored.sort(
      (a, b) =>
        b.match.matchScore - a.match.matchScore ||
        (b.job.postedAt?.getTime() ?? b.job.createdAt.getTime()) - (a.job.postedAt?.getTime() ?? a.job.createdAt.getTime()),
    );
    const top = scored.slice(0, RESULT_LIMIT);
    await this.persistMatches(userId, candidate.profile.id, top);
    return top;
  }

  /** Stores scores for the shown jobs in one batch. Existing rows keep any AI-written explanation. */
  private async persistMatches(userId: string, profileId: string, items: RecommendationItem[]) {
    if (!items.length) return;
    try {
      const existing = await this.prisma.jobMatch.findMany({
        where: { profileId, jobId: { in: items.map((i) => i.job.id) } },
        select: { jobId: true },
      });
      const have = new Set(existing.map((e) => e.jobId));
      const ops = items.map(({ job, match }) => {
        const data = {
          matchScore: match.matchScore,
          matchedSkills: match.matchedSkills as Prisma.InputJsonValue,
          missingSkills: match.missingSkills as Prisma.InputJsonValue,
          scoreBreakdown: match.scoreBreakdown as unknown as Prisma.InputJsonValue,
        };
        return have.has(job.id)
          ? this.prisma.jobMatch.update({ where: { profileId_jobId: { profileId, jobId: job.id } }, data })
          : this.prisma.jobMatch.create({ data: { userId, profileId, jobId: job.id, explanation: match.explanation, ...data } });
      });
      await this.prisma.$transaction(ops);
    } catch {
      // Caching scores is an optimisation; the response is still correct without it.
    }
  }

  /** What the user liked / disliked, summarised as companies and role families. */
  private async tasteProfile(liked: string[], disliked: string[]): Promise<TasteProfile> {
    const ids = [...liked.slice(0, 50), ...disliked.slice(0, 50)];
    if (!ids.length) return { likedCompanies: new Set(), dislikedCompanies: new Set(), likedFamilies: new Set(), dislikedFamilies: new Set() };
    const jobs = await this.prisma.job.findMany({ where: { id: { in: ids } }, select: { id: true, companyName: true, title: true } });
    const taste: TasteProfile = { likedCompanies: new Set(), dislikedCompanies: new Set(), likedFamilies: new Set(), dislikedFamilies: new Set() };
    const likedSet = new Set(liked);
    for (const j of jobs) {
      const company = j.companyName.toLowerCase();
      const fams = roleFamiliesOf(j.title);
      if (likedSet.has(j.id)) {
        taste.likedCompanies.add(company);
        fams.forEach((f) => taste.likedFamilies.add(f));
      } else {
        taste.dislikedCompanies.add(company);
        fams.forEach((f) => taste.dislikedFamilies.add(f));
      }
    }
    return taste;
  }

  async recordFeedback(userId: string, jobId: string, signal: 'RELEVANT' | 'NOT_RELEVANT' | 'DISMISSED', reason?: string) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId }, select: { id: true } });
    if (!job) throw new NotFoundException('Job not found');
    return this.prisma.jobFeedback.upsert({
      where: { userId_jobId: { userId, jobId } },
      update: { signal, reason: reason?.slice(0, 300) ?? null },
      create: { userId, jobId, signal, reason: reason?.slice(0, 300) ?? null },
    });
  }

  async clearFeedback(userId: string, jobId: string) {
    await this.prisma.jobFeedback.deleteMany({ where: { userId, jobId } });
    return { cleared: true };
  }
}

interface TasteProfile {
  likedCompanies: Set<string>;
  dislikedCompanies: Set<string>;
  likedFamilies: Set<string>;
  dislikedFamilies: Set<string>;
}

/** Small nudge from past thumbs up / down; never enough to override a poor fit on its own. */
export function tasteAdjustment(taste: TasteProfile, job: { companyName: string; title: string }): number {
  let adj = 0;
  const company = job.companyName.toLowerCase();
  const fams = roleFamiliesOf(job.title);
  if (taste.likedCompanies.has(company)) adj += 4;
  if (taste.dislikedCompanies.has(company)) adj -= 8;
  if (fams.some((f) => taste.likedFamilies.has(f))) adj += 4;
  if (fams.some((f) => taste.dislikedFamilies.has(f))) adj -= 6;
  return adj;
}

const analyzeMatchSchema = z.object({ profileId: z.string().uuid().optional() }).optional();
const matchFeedbackSchema = z.object({
  signal: z.string().max(40),
  reason: z.string().max(300).optional(),
});

@ApiTags('Matching')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('matching')
export class MatchingController {
  constructor(private readonly matchingService: MatchingService) {}

  @Post('analyze/:jobId')
  analyze(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Body(new ZodValidationPipe(analyzeMatchSchema)) body?: { profileId?: string },
  ) {
    return this.matchingService.analyzeJobForUser(user.userId, jobId, body?.profileId);
  }

  @Post('feedback/:jobId')
  feedback(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Body(new ZodValidationPipe(matchFeedbackSchema)) body: { signal: string; reason?: string },
  ) {
    const signal = String(body?.signal || '').toUpperCase();
    if (signal !== 'RELEVANT' && signal !== 'NOT_RELEVANT' && signal !== 'DISMISSED') {
      throw new BadRequestException('signal must be RELEVANT, NOT_RELEVANT or DISMISSED');
    }
    return this.matchingService.recordFeedback(user.userId, jobId, signal, body?.reason);
  }

  @Delete('feedback/:jobId')
  clearFeedback(@CurrentUser() user: AuthenticatedUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.matchingService.clearFeedback(user.userId, jobId);
  }

  @Get('recommendations')
  recommendations(
    @CurrentUser() user: AuthenticatedUser,
    @Query('profileId') profileId?: string,
    @Query('jobTypes') jobTypes?: string,
    @Query('experience') experience?: string,
  ) {
    const exp = experience !== undefined && experience !== '' && Number.isFinite(Number(experience)) ? Number(experience) : null;
    return this.matchingService.recommendations(user.userId, profileId, { types: parseJobFilterTypes(jobTypes), experience: exp });
  }
}

@Module({
  imports: [ProfilesModule, AIModule],
  controllers: [MatchingController],
  providers: [MatchingService],
  exports: [MatchingService],
})
export class MatchingModule {}
