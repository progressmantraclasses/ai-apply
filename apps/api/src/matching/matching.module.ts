import { createHash } from 'crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import { Prisma, type Job } from '@prisma/client';
import type { CandidatePreferences, JobMatchDto, ParsedResumeData } from '@applypilot/shared-types';
import { AIModule, AIService } from '../ai/ai.module';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { z } from 'zod';
import { CacheService } from '../common/cache.module';
import { canUserAccessJob } from '../common/job-access';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { type JobFilter, parseJobFilterTypes } from '@applypilot/config';
import { buildJobFilterWhere } from '../jobs/job-filter';
import { PrismaService } from '../prisma/prisma.module';
import { ProfilesModule, ProfilesService } from '../profiles/profiles.module';
import { resolveDesignation, resolveExperienceYears, resolveSkills, titleSearchTerms } from './candidate';
import {
  type JobFeatures,
  type JobLevelColumns,
  type PreparedCandidate,
  buildResumeGaps,
  dedupeKey,
  jobFeatures,
  prepareCandidate,
  roleFamiliesOf,
  scoreJob,
  scorePrepared,
} from './scoring';

/** Application states that mean the user has already acted on a job, so it should not be recommended again. */
const ACTED_STATUSES = ['APPLIED', 'INTERVIEW', 'ASSESSMENT', 'OFFER', 'REJECTED', 'WITHDRAWN', 'AWAITING_APPROVAL', 'READY_TO_APPLY'] as const;
const POOL_NEWEST = 250;
const POOL_ROLE_MATCH = 150;
const RESULT_LIMIT = 50;
/** Postings with no closing date are treated as filled after this long. */
const STALE_AFTER_DAYS = 90;
const FEATURE_CACHE_MAX = 3_000;
const PERSIST_EVERY_SECONDS = 600;

export interface RecommendationItem {
  job: Prisma.JobGetPayload<{ include: { source: true } }>;
  match: JobMatchDto & { reasons: NonNullable<JobMatchDto['reasons']>; confidence: NonNullable<JobMatchDto['confidence']> };
}

type Candidate = NonNullable<Awaited<ReturnType<MatchingService['loadCandidate']>>>;
type PoolJob = Omit<RecommendationItem['job'], 'description'> & { description?: string };

/** What a user has done with jobs so far, reduced to what ranking needs. */
interface UserHistory {
  hide: string[];
  /** Same posting listed by another source. */
  hideKeys: string[];
  taste: TasteProfile;
}

export interface RankingContext {
  candidate: Candidate;
  history: UserHistory;
  /** Changes whenever the profile, resume, preferences, applications or feedback change. */
  version: string;
}

@Injectable()
export class MatchingService {
  /** Per-posting work (skill extraction etc.), keyed by job id + updatedAt. Holds public job data only, never user data. */
  private readonly features = new Map<string, { version: number; description: string; features: JobFeatures }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly profilesService: ProfilesService,
    private readonly aiService: AIService,
    @Optional() private readonly cache?: CacheService,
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
    const [profiles, resume] = await Promise.all([
      this.profilesService.list(userId),
      // The default resume, else the newest one the user uploaded; one tailored to a single job is a last resort.
      this.prisma.resume.findFirst({
        where: { userId, parseStatus: { not: 'FAILED' } },
        orderBy: [{ isDefault: 'desc' }, { kind: 'asc' }, { createdAt: 'desc' }],
        select: { parsedData: true },
      }),
    ]);
    const profile = profileId ? profiles.find((p) => p.id === profileId) : (profiles.find((p) => p.isDefault) ?? profiles[0]);
    if (!profile) return null;
    const parsed = (resume?.parsedData ?? null) as Partial<ParsedResumeData> | null;
    return {
      profile,
      skills: resolveSkills(profile, parsed),
      experienceYears: resolveExperienceYears(profile, parsed),
      designation: resolveDesignation(profile, parsed),
      location: profile.location ?? parsed?.location ?? null,
    };
  }

  prepare(candidate: Candidate): PreparedCandidate {
    return prepareCandidate({
      candidateSkills: candidate.skills,
      candidateExperienceYears: candidate.experienceYears,
      candidateLocation: candidate.location,
      candidateDesignation: candidate.designation,
      preferences: candidate.profile.preferences as CandidatePreferences | null,
    });
  }

  private featuresFor(job: Job): JobFeatures {
    const version = job.updatedAt?.getTime() ?? 0;
    const hit = this.features.get(job.id);
    if (hit && hit.version === version) return hit.features;
    const features = jobFeatures(job);
    this.features.delete(job.id);
    if (this.features.size >= FEATURE_CACHE_MAX) {
      let drop = Math.ceil(FEATURE_CACHE_MAX / 10);
      for (const k of this.features.keys()) {
        this.features.delete(k);
        if (--drop <= 0) break;
      }
    }
    this.features.set(job.id, { version, description: job.description, features });
    return features;
  }

  /** Pass `prepared` when scoring many jobs for one candidate. */
  scoreForCandidate(candidate: Candidate, job: Job, prepared: PreparedCandidate = this.prepare(candidate)) {
    const r = scorePrepared(prepared, job, this.featuresFor(job));
    return { ...r, resumeGaps: buildResumeGaps(r.missingSkills) };
  }

  /**
   * Full analysis of one job (job card opened). The rule-based result is returned at once. The AI-written summary is
   * produced in the background and returned the next time the same match is opened, so no request waits for an LLM.
   */
  async analyzeJobForUser(userId: string, jobId: string, profileId?: string) {
    const [job, candidate, stored] = await Promise.all([
      this.prisma.job.findUnique({ where: { id: jobId } }),
      this.loadCandidate(userId, profileId),
      this.prisma.jobMatch.findMany({ where: { userId, jobId } }),
    ]);
    if (!job || !canUserAccessJob(job, userId)) throw new NotFoundException('Job not found');
    if (!candidate) throw new BadRequestException('Create a candidate profile before analyzing job matches');

    const computed = this.scoreForCandidate(candidate, job);
    const extras = {
      experienceCompatibility: computed.experienceCompatibility,
      locationCompatibility: computed.locationCompatibility,
      reasons: computed.reasons,
      confidence: computed.confidence,
      resumeGaps: computed.resumeGaps,
    };
    const previous = stored.find((m) => m.profileId === candidate.profile.id);
    const sameMatch =
      previous &&
      previous.matchScore === computed.matchScore &&
      hash([previous.matchedSkills, previous.missingSkills]) === hash([computed.matchedSkills, computed.missingSkills]);
    // An AI summary is reused only while the score and skills it describes are still the current ones.
    if (sameMatch && !RULE_TEXT.test(previous.explanation)) return { ...previous, ...extras };

    const data = {
      matchScore: computed.matchScore,
      matchedSkills: computed.matchedSkills as Prisma.InputJsonValue,
      missingSkills: computed.missingSkills as Prisma.InputJsonValue,
      scoreBreakdown: computed.scoreBreakdown as unknown as Prisma.InputJsonValue,
      explanation: computed.explanation,
    };
    const saved = await this.prisma.jobMatch.upsert({
      where: { profileId_jobId: { profileId: candidate.profile.id, jobId: job.id } },
      update: data,
      create: { userId, profileId: candidate.profile.id, jobId: job.id, ...data },
    });
    void this.writeSummary(userId, saved.id, job, computed);
    return { ...saved, ...extras };
  }

  private async writeSummary(
    userId: string,
    matchId: string,
    job: { title: string; companyName: string },
    match: { matchScore: number; matchedSkills: string[]; missingSkills: string[] },
  ) {
    try {
      if (this.cache && !(await this.cache.acquire(`match-summary:${matchId}`, 120))) return;
      const provider = await this.aiService.getProviderForUser(userId);
      const { data } = await provider.summarizeMatch({
        jobTitle: job.title,
        companyName: job.companyName,
        matchScore: match.matchScore,
        matchedSkills: match.matchedSkills,
        missingSkills: match.missingSkills,
      });
      // Skipped if the score moved on while the model was writing.
      if (data.explanation) {
        await this.prisma.jobMatch.updateMany({ where: { id: matchId, userId, matchScore: match.matchScore }, data: { explanation: data.explanation } });
      }
    } catch {
      // The rule-based explanation is already good enough; an AI outage must not affect the job card.
    }
  }

  /** Jobs this user should never see again (acted on, dismissed, marked not relevant) and what they liked. */
  private async loadHistory(userId: string): Promise<UserHistory> {
    const job = { select: { companyName: true, title: true, location: true } };
    const [apps, feedback] = await Promise.all([
      this.prisma.application.findMany({
        where: { userId, status: { in: [...ACTED_STATUSES] } },
        select: { jobId: true, job },
        orderBy: { createdAt: 'desc' },
        take: 2_000,
      }),
      this.prisma.jobFeedback.findMany({ where: { userId }, select: { jobId: true, signal: true, job }, orderBy: { updatedAt: 'desc' }, take: 2_000 }),
    ]);
    const hide = new Set<string>();
    const hideKeys = new Set<string>();
    const taste: TasteProfile = { likedCompanies: new Set(), dislikedCompanies: new Set(), likedFamilies: new Set(), dislikedFamilies: new Set() };
    let liked = 0;
    let disliked = 0;
    for (const a of apps) {
      hide.add(a.jobId);
      if (a.job) hideKeys.add(dedupeKey(a.job));
    }
    for (const f of feedback) {
      const isLike = f.signal === 'RELEVANT';
      if (f.signal === 'DISMISSED' || f.signal === 'NOT_RELEVANT') {
        hide.add(f.jobId);
        if (f.job) hideKeys.add(dedupeKey(f.job));
      }
      if (!f.job || (!isLike && f.signal !== 'NOT_RELEVANT') || (isLike ? ++liked : ++disliked) > 50) continue;
      (isLike ? taste.likedCompanies : taste.dislikedCompanies).add(f.job.companyName.toLowerCase());
      for (const fam of roleFamiliesOf(f.job.title)) (isLike ? taste.likedFamilies : taste.dislikedFamilies).add(fam);
    }
    return { hide: [...hide], hideKeys: [...hideKeys], taste };
  }

  /** Everything about the user that ranking depends on, always read fresh, plus a version for keying derived caches. */
  async rankingContext(userId: string, profileId?: string): Promise<RankingContext | null> {
    const [candidate, history] = await Promise.all([this.loadCandidate(userId, profileId), this.loadHistory(userId)]);
    if (!candidate) return null;
    const { taste } = history;
    const version = hash([
      userId,
      candidate.profile.id,
      candidate.skills,
      candidate.experienceYears,
      candidate.designation,
      candidate.location,
      candidate.profile.preferences,
      history.hide,
      [taste.likedCompanies, taste.dislikedCompanies, taste.likedFamilies, taste.dislikedFamilies].map((s) => [...s]),
    ]);
    return { candidate, history, version };
  }

  /** Candidate pool: newest jobs plus jobs whose title is in the candidate's field, so a good older job still gets scored. */
  private async candidatePool(where: Prisma.JobWhereInput[], roles: string[]): Promise<Job[]> {
    const orderBy: Prisma.JobOrderByWithRelationInput[] = [{ postedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }];
    const terms = titleSearchTerms(roles, roleFamiliesOf);
    // Descriptions are most of the row size and are usually cached already, so they are fetched separately.
    const query = { include: { source: true }, omit: { description: true }, orderBy } as const;
    const [newest, byRole] = await Promise.all([
      this.prisma.job.findMany({ ...query, where: { AND: where }, take: POOL_NEWEST }),
      terms.length
        ? this.prisma.job.findMany({
            ...query,
            where: { AND: [...where, { OR: terms.map((t) => ({ title: { contains: t, mode: 'insensitive' as const } })) }] },
            take: POOL_ROLE_MATCH,
          })
        : Promise.resolve([]),
    ]);
    const jobs = new Map<string, PoolJob>();
    for (const j of [...newest, ...byRole] as PoolJob[]) if (!jobs.has(j.id)) jobs.set(j.id, j);

    const missing: string[] = [];
    for (const j of jobs.values()) {
      if (j.description !== undefined) continue;
      const cached = this.features.get(j.id);
      if (cached && cached.version === j.updatedAt.getTime()) j.description = cached.description;
      else missing.push(j.id);
    }
    if (missing.length) {
      const rows = await this.prisma.job.findMany({ where: { id: { in: missing } }, select: { id: true, description: true } });
      for (const r of rows) {
        const j = jobs.get(r.id);
        if (j) j.description = r.description;
      }
    }
    // A job deleted between the two reads has no description and is dropped.
    return [...jobs.values()].filter((j) => j.description !== undefined) as Job[];
  }

  /** Skips postings the candidate has no realistic chance at, so the limited pool is spent on ones they do. */
  private levelWhere(years: number | null, filter: JobFilter, prefs: CandidatePreferences | null): Prisma.JobWhereInput[] {
    if (years === null) return [];
    const out: Prisma.JobWhereInput[] = [{ OR: [{ minExperience: null }, { minExperience: { lte: years + 3 } }] }];
    if (years < 2) out.push({ OR: [{ careerLevel: null }, { careerLevel: { not: 'SENIOR' } }] });
    const wantsEntry = filter.types.length > 0 || (prefs?.preferredEmploymentTypes ?? []).some((t) => /intern/i.test(t));
    if (years >= 5 && !wantsEntry) out.push({ OR: [{ careerLevel: null }, { careerLevel: { not: 'INTERN' } }] });
    return out;
  }

  async recommendations(
    userId: string,
    profileId?: string,
    filter: JobFilter = { types: [] },
    context?: RankingContext | null,
  ): Promise<RecommendationItem[]> {
    const ctx = context ?? (await this.rankingContext(userId, profileId));
    if (!ctx) return [];
    const { candidate, history } = ctx;
    const now = new Date();
    const staleBefore = new Date(now.getTime() - STALE_AFTER_DAYS * 86_400_000);
    const prefs = candidate.profile.preferences as CandidatePreferences | null;

    const where: Prisma.JobWhereInput[] = [
      { isBoardActive: true, approvalStatus: 'APPROVED' },
      { OR: [{ expiresAt: { gt: now } }, { expiresAt: null, postedAt: { gte: staleBefore } }, { expiresAt: null, postedAt: null, createdAt: { gte: staleBefore } }] },
      { OR: [{ linkStatus: null }, { linkStatus: { not: 'DEAD' } }] },
      ...(history.hide.length ? [{ id: { notIn: history.hide } }] : []),
      ...this.levelWhere(candidate.experienceYears, filter, prefs),
      ...buildJobFilterWhere(filter),
    ];
    const roles = prefs?.targetRoles?.some((r) => r.trim()) ? prefs.targetRoles : candidate.designation ? [candidate.designation] : [];
    const pool = await this.candidatePool(where, roles);
    if (!pool.length) return [];

    const prepared = this.prepare(candidate);
    const hiddenKeys = new Set(history.hideKeys);
    const best = new Map<string, { job: Job; score: number; computed: ReturnType<typeof scorePrepared> }>();
    let sliceStart = Date.now();
    for (const job of pool) {
      // First run after a deploy has to read every posting; let other requests through while that happens.
      if (Date.now() - sliceStart > 20) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        sliceStart = Date.now();
      }
      const key = dedupeKey(job);
      if (hiddenKeys.has(key)) continue;
      const computed = scorePrepared(prepared, job, this.featuresFor(job), now);
      if (computed.excludedReason) continue;
      const score = Math.max(0, Math.min(100, computed.matchScore + tasteAdjustment(history.taste, job)));
      const prev = best.get(key);
      if (!prev || score > prev.score) best.set(key, { job, score, computed });
    }

    const time = (j: Job) => (j.postedAt ?? j.createdAt).getTime();
    const top = [...best.values()]
      .sort((a, b) => b.score - a.score || time(b.job) - time(a.job))
      .slice(0, RESULT_LIMIT)
      .map(({ job, score, computed }): RecommendationItem => ({
        job: job as RecommendationItem['job'],
        match: {
          jobId: job.id,
          profileId: candidate.profile.id,
          matchScore: score,
          matchedSkills: computed.matchedSkills,
          missingSkills: computed.missingSkills,
          experienceCompatibility: computed.experienceCompatibility,
          locationCompatibility: computed.locationCompatibility,
          scoreBreakdown: computed.scoreBreakdown,
          // The text quotes the score, so it has to follow the like / dislike adjustment.
          explanation: score === computed.matchScore ? computed.explanation : computed.explanation.replace(`(${computed.matchScore}%)`, `(${score}%)`),
          reasons: computed.reasons,
          confidence: computed.confidence,
          resumeGaps: buildResumeGaps(computed.missingSkills),
        },
      }));
    void this.persistMatches(userId, candidate.profile.id, top);
    return top;
  }

  /**
   * Stores scores for the shown jobs. Runs after the response and at most once per ten minutes per profile, and only
   * writes rows whose score changed. Existing rows keep their explanation.
   */
  private async persistMatches(userId: string, profileId: string, items: RecommendationItem[]) {
    if (!items.length) return;
    try {
      if (this.cache && !(await this.cache.acquire(`match-persist:${userId}:${profileId}`, PERSIST_EVERY_SECONDS))) return;
      const existing = await this.prisma.jobMatch.findMany({
        where: { profileId, jobId: { in: items.map((i) => i.job.id) } },
        select: { jobId: true, matchScore: true },
      });
      const have = new Map(existing.map((e) => [e.jobId, e.matchScore]));
      const dataOf = (match: RecommendationItem['match']) => ({
        matchScore: match.matchScore,
        matchedSkills: match.matchedSkills as Prisma.InputJsonValue,
        missingSkills: match.missingSkills as Prisma.InputJsonValue,
        scoreBreakdown: match.scoreBreakdown as unknown as Prisma.InputJsonValue,
      });
      const fresh = items.filter((i) => !have.has(i.job.id));
      if (fresh.length) {
        await this.prisma.jobMatch.createMany({
          data: fresh.map(({ job, match }) => ({ userId, profileId, jobId: job.id, explanation: match.explanation, ...dataOf(match) })),
          skipDuplicates: true,
        });
      }
      const changed = items.filter((i) => have.has(i.job.id) && have.get(i.job.id) !== i.match.matchScore);
      if (changed.length) {
        await this.prisma.$transaction(
          changed.map(({ job, match }) => this.prisma.jobMatch.update({ where: { profileId_jobId: { profileId, jobId: job.id } }, data: dataOf(match) })),
        );
      }
    } catch {
      // Storing scores is an optimisation; the response is still correct without it.
    }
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

/** Start of every explanation written by the rule-based scorer, as opposed to an AI summary. */
const RULE_TEXT = /^(?:(?:Strong|Decent|Weak) match \(|Hidden from your picks)/;

const hash = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex');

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
