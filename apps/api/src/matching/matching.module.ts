import {
  BadRequestException,
  Body,
  Controller,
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
import { Prisma } from '@prisma/client';
import { MATCH_WEIGHTS } from '@applypilot/config';
import type { CandidatePreferences, JobMatchDto, MatchScoreBreakdown } from '@applypilot/shared-types';
import { AIModule, AIService } from '../ai/ai.module';
import { extractMinimumExperienceYears, extractSkillsFromText } from '../ai/ai-provider';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { type JobFilter, parseJobFilterTypes } from '@applypilot/config';
import { buildJobFilterWhere } from '../jobs/job-filter';
import { PrismaService } from '../prisma/prisma.module';
import { ProfilesModule, ProfilesService } from '../profiles/profiles.module';

@Injectable()
export class MatchingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profilesService: ProfilesService,
    private readonly aiService: AIService,
  ) {}

  computeTransparentScore(params: {
    candidateSkills: string[];
    candidateExperienceYears: number | null;
    candidateLocation: string | null;
    preferences: CandidatePreferences | null;
    jobTitle: string;
    companyName: string;
    jobDescription: string;
    jobLocation: string | null;
    jobEmploymentType: string | null;
    jobWorkMode: string | null;
  }): Omit<JobMatchDto, 'jobId' | 'profileId'> {
    const requiredSkills = extractSkillsFromText(`${params.jobTitle} ${params.jobDescription}`);
    const candidateSkillSet = new Set(params.candidateSkills.map((s) => s.toLowerCase()));

    const matchedSkills = requiredSkills.filter((s) => candidateSkillSet.has(s.toLowerCase()));
    const missingSkills = requiredSkills.filter((s) => !candidateSkillSet.has(s.toLowerCase()));

    const skillsScore =
      requiredSkills.length > 0
        ? Math.round((matchedSkills.length / requiredSkills.length) * 100)
        : params.candidateSkills.length > 0
          ? 75
          : 40;

    const minExp = extractMinimumExperienceYears(params.jobDescription);
    let experienceScore = 80;
    let experienceCompatibility = 'Experience level aligns well';
    if (minExp !== null && params.candidateExperienceYears !== null) {
      if (params.candidateExperienceYears >= minExp) {
        experienceScore = 100;
        experienceCompatibility = `Meets requirement (${params.candidateExperienceYears} yrs vs ${minExp}+ yrs required)`;
      } else {
        const ratio = Math.max(0.2, params.candidateExperienceYears / minExp);
        experienceScore = Math.round(ratio * 100);
        experienceCompatibility = `Below target (${params.candidateExperienceYears} yrs vs ${minExp}+ yrs required)`;
      }
    }

    const prefLocations = (params.preferences?.preferredJobLocations ?? []).map((l) => l.toLowerCase());
    const jobLocLower = (params.jobLocation || '').toLowerCase();
    const isRemote = jobLocLower.includes('remote') || (params.jobWorkMode || '').toLowerCase() === 'remote';
    let locationScore = 70;
    let locationCompatibility = 'Location neutral';

    if (isRemote && (prefLocations.includes('remote') || (params.preferences?.preferredWorkModes ?? []).some((m) => m.toLowerCase() === 'remote'))) {
      locationScore = 100;
      locationCompatibility = 'Remote preference matched';
    } else if (
      params.candidateLocation &&
      jobLocLower &&
      (jobLocLower.includes(params.candidateLocation.toLowerCase()) ||
        prefLocations.some((l) => jobLocLower.includes(l)))
    ) {
      locationScore = 100;
      locationCompatibility = `Matches preferred location (${params.jobLocation})`;
    }

    const prefTypes = (params.preferences?.preferredEmploymentTypes ?? []).map((t) => t.toLowerCase());
    const empMatch =
      !params.jobEmploymentType ||
      prefTypes.length === 0 ||
      prefTypes.some((t) => params.jobEmploymentType!.toLowerCase().includes(t));
    const employmentPreferenceScore = empMatch ? 100 : 50;

    const matchScore = Math.round(
      skillsScore * MATCH_WEIGHTS.skills +
        experienceScore * MATCH_WEIGHTS.experience +
        locationScore * MATCH_WEIGHTS.location +
        employmentPreferenceScore * MATCH_WEIGHTS.employmentPreference,
    );

    const scoreBreakdown: MatchScoreBreakdown = {
      skillsScore,
      experienceScore,
      locationScore,
      employmentPreferenceScore,
      weights: { ...MATCH_WEIGHTS },
    };

    const explanation = `Job Match: ${matchScore}% — Skills (${skillsScore}%), Experience (${experienceScore}%), Location (${locationScore}%), Preferences (${employmentPreferenceScore}%).`;

    return {
      matchScore,
      matchedSkills,
      missingSkills,
      experienceCompatibility,
      locationCompatibility,
      scoreBreakdown,
      explanation,
    };
  }

  async analyzeJobForUser(userId: string, jobId: string, profileId?: string) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('Job not found');

    const profiles = await this.profilesService.list(userId);
    const targetProfile = profileId
      ? profiles.find((p) => p.id === profileId)
      : profiles.find((p) => p.isDefault) ?? profiles[0];

    if (!targetProfile) {
      throw new BadRequestException('Create a candidate profile before analyzing job matches');
    }

    const defaultResume = await this.prisma.resume.findFirst({
      where: { userId, isDefault: true },
    });
    const resumeSkills =
      (defaultResume?.parsedData as { skills?: string[] } | null)?.skills ?? [];
    const combinedSkills = Array.from(
      new Set([...targetProfile.skills.map((s) => s.name), ...resumeSkills]),
    );

    const computed = this.computeTransparentScore({
      candidateSkills: combinedSkills,
      candidateExperienceYears: targetProfile.experienceYears,
      candidateLocation: targetProfile.location,
      preferences: targetProfile.preferences as CandidatePreferences | null,
      jobTitle: job.title,
      companyName: job.companyName,
      jobDescription: job.description,
      jobLocation: job.location,
      jobEmploymentType: job.employmentType,
      jobWorkMode: job.workMode,
    });

    const provider = await this.aiService.getProviderForUser(userId);
    const summary = await provider.summarizeMatch({
      jobTitle: job.title,
      companyName: job.companyName,
      matchScore: computed.matchScore,
      matchedSkills: computed.matchedSkills,
      missingSkills: computed.missingSkills,
    });

    const saved = await this.prisma.jobMatch.upsert({
      where: {
        profileId_jobId: {
          profileId: targetProfile.id,
          jobId: job.id,
        },
      },
      update: {
        matchScore: computed.matchScore,
        matchedSkills: computed.matchedSkills as Prisma.InputJsonValue,
        missingSkills: computed.missingSkills as Prisma.InputJsonValue,
        scoreBreakdown: computed.scoreBreakdown as unknown as Prisma.InputJsonValue,
        explanation: summary.data.explanation,
      },
      create: {
        userId,
        profileId: targetProfile.id,
        jobId: job.id,
        matchScore: computed.matchScore,
        matchedSkills: computed.matchedSkills as Prisma.InputJsonValue,
        missingSkills: computed.missingSkills as Prisma.InputJsonValue,
        scoreBreakdown: computed.scoreBreakdown as unknown as Prisma.InputJsonValue,
        explanation: summary.data.explanation,
      },
    });

    return {
      ...saved,
      experienceCompatibility: computed.experienceCompatibility,
      locationCompatibility: computed.locationCompatibility,
    };
  }

  async recommendations(userId: string, profileId?: string, filter: JobFilter = { types: [] }) {
    const profiles = await this.profilesService.list(userId);
    const targetProfile = profileId
      ? profiles.find((p) => p.id === profileId)
      : profiles.find((p) => p.isDefault) ?? profiles[0];

    if (!targetProfile) return [];

    const jobs = await this.prisma.job.findMany({
      // Same job-type / experience filter as the job board, applied before the 30-job cap.
      where: { AND: [{ isBoardActive: true, approvalStatus: 'APPROVED' }, ...buildJobFilterWhere(filter)] },
      include: { source: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    const results = [];
    for (const job of jobs) {
      const existing = await this.prisma.jobMatch.findUnique({
        where: {
          profileId_jobId: {
            profileId: targetProfile.id,
            jobId: job.id,
          },
        },
      });
      const match = existing ?? (await this.analyzeJobForUser(userId, job.id, targetProfile.id));
      results.push({ job, match });
    }

    return results.sort((a, b) => b.match.matchScore - a.match.matchScore);
  }
}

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
    @Body() body: { profileId?: string },
  ) {
    return this.matchingService.analyzeJobForUser(user.userId, jobId, body?.profileId);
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
