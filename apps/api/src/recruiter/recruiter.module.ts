import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import type { CustomQuestionField } from '@applypilot/shared-types';
import { MIN_RECRUITER_STIPEND_INR } from '@applypilot/config';
import {
  recruiterPostJobSchema,
  recruiterUpdateJobSchema,
  updateApplicationStatusSchema,
} from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RecruiterGuard } from '../auth/recruiter.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { JobsModule, parseDeadlineDate } from '../jobs/jobs.module';
import { jobLevelData } from '../jobs/job-filter';
import { PrismaService } from '../prisma/prisma.module';

const COMMON_SKILL_KEYWORDS = [
  'typescript',
  'javascript',
  'react',
  'next.js',
  'nextjs',
  'node.js',
  'nodejs',
  'nestjs',
  'python',
  'django',
  'fastapi',
  'java',
  'spring',
  'go',
  'golang',
  'rust',
  'c++',
  'sql',
  'postgresql',
  'mysql',
  'mongodb',
  'redis',
  'docker',
  'kubernetes',
  'aws',
  'gcp',
  'azure',
  'graphql',
  'tailwind',
  'figma',
  'git',
  'linux',
  'ml',
  'machine learning',
  'ai',
  'llm',
  'flutter',
  'react native',
  'android',
  'ios',
  'swift',
  'kotlin',
];

function computeCandidateAnalysis(
  job: { title: string; description: string; location?: string | null; workMode?: string | null },
  candidateSkills: string[],
  profile: {
    experienceYears?: number | null;
    location?: string | null;
    linkedinUrl?: string | null;
    githubUrl?: string | null;
    portfolioUrl?: string | null;
  },
) {
  const jobText = `${job.title} ${job.description}`.toLowerCase();
  const normalizedCandSkills = candidateSkills.map((s) => s.trim()).filter(Boolean);
  const candLowerSet = new Set(normalizedCandSkills.map((s) => s.toLowerCase()));

  // Extract required skills mentioned in the job text
  const detectedJobSkills = COMMON_SKILL_KEYWORDS.filter((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(jobText);
  });

  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];

  if (detectedJobSkills.length > 0) {
    for (const reqSkill of detectedJobSkills) {
      const hasSkill = Array.from(candLowerSet).some(
        (cs) => cs === reqSkill || cs.includes(reqSkill) || reqSkill.includes(cs),
      );
      if (hasSkill) matchedSkills.push(reqSkill);
      else missingSkills.push(reqSkill);
    }
  } else {
    // Fallback token overlap against title/description if no catalog skills matched
    for (const cs of normalizedCandSkills) {
      if (jobText.includes(cs.toLowerCase())) {
        matchedSkills.push(cs);
      }
    }
  }

  let skillScore = 60;
  if (detectedJobSkills.length > 0) {
    skillScore = Math.round((matchedSkills.length / detectedJobSkills.length) * 100);
  } else if (normalizedCandSkills.length > 0) {
    skillScore = Math.min(95, 55 + matchedSkills.length * 10);
  }

  // Location & portfolio/experience bonus signals
  const jobLoc = (job.location || '').toLowerCase();
  const candLoc = (profile.location || '').toLowerCase();
  const isRemote = (job.workMode || '').toLowerCase().includes('remote') || jobLoc.includes('remote');
  const locationMatch = Boolean(isRemote || (jobLoc && candLoc && (candLoc.includes(jobLoc) || jobLoc.includes(candLoc))));

  const profileCompleteness =
    (normalizedCandSkills.length > 0 ? 15 : 0) +
    (profile.linkedinUrl ? 10 : 0) +
    (profile.githubUrl || profile.portfolioUrl ? 10 : 0) +
    (typeof profile.experienceYears === 'number' ? 10 : 0);

  const matchScore = Math.max(
    15,
    Math.min(100, Math.round(skillScore * 0.72 + (locationMatch ? 12 : 4) + profileCompleteness * 0.35)),
  );

  return {
    matchScore,
    matchedSkills: matchedSkills.slice(0, 12),
    missingSkills: missingSkills.slice(0, 10),
    locationMatch,
    hasLinks: Boolean(profile.linkedinUrl || profile.githubUrl || profile.portfolioUrl),
  };
}

@Injectable()
export class RecruiterService {
  constructor(private readonly prisma: PrismaService) {}

  private async getRecruiterUser(userId: string) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        companyDomain: true,
        companyName: true,
        displayName: true,
      },
    });
    if (!u) throw new NotFoundException('Recruiter account not found');
    return u;
  }

  private buildCompanyRecruiterWhere(recruiter: { id: string; companyDomain: string | null }): Prisma.JobWhereInput {
    return recruiter.companyDomain
      ? {
          recruiterUserId: { not: null },
          OR: [
            { recruiterUserId: recruiter.id },
            { recruiter: { companyDomain: recruiter.companyDomain } },
          ],
        }
      : { recruiterUserId: recruiter.id };
  }

  async listJobs(
    userId: string,
    params: { scope?: string; q?: string; page?: number; limit?: number },
  ) {
    const recruiter = await this.getRecruiterUser(userId);
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(50, Math.max(5, Number(params.limit || 15)));
    const q = params.q?.trim();

    // STRICTLY show ONLY recruiter-created job boards (never external/extension/ATS scraped jobs)
    const scopeWhere: Prisma.JobWhereInput =
      params.scope === 'MY_POSTS'
        ? { recruiterUserId: recruiter.id }
        : this.buildCompanyRecruiterWhere(recruiter);

    const where: Prisma.JobWhereInput = {
      AND: [
        scopeWhere,
        ...(q
          ? [
              {
                OR: [
                  { title: { contains: q, mode: 'insensitive' as const } },
                  { companyName: { contains: q, mode: 'insensitive' as const } },
                  { location: { contains: q, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    };

    const companyWhere = this.buildCompanyRecruiterWhere(recruiter);
    const [items, total, companyTotal, totalApplicants] = await Promise.all([
      this.prisma.job.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          source: { select: { sourceType: true } },
          recruiter: { select: { email: true, companyDomain: true } },
          _count: { select: { applications: true, automationSessions: true } },
        },
      }),
      this.prisma.job.count({ where }),
      this.prisma.job.count({ where: companyWhere }),
      this.prisma.application.count({ where: { job: companyWhere } }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      recruiter: {
        email: recruiter.email,
        companyDomain: recruiter.companyDomain,
        companyName: recruiter.companyName,
        companyJobsCount: companyTotal,
        totalApplicants,
      },
    };
  }

  async postJob(
    userId: string,
    dto: {
      title: string;
      companyName?: string;
      description: string;
      location?: string | null;
      employmentType?: string | null;
      workMode?: string | null;
      salaryMin: number;
      salaryMax?: number | null;
      currency?: string;
      applicationMode: 'OUR_PLATFORM' | 'EXTERNAL_PORTAL';
      applicationUrl?: string | null;
      expiresAt?: string | null;
      customQuestions?: CustomQuestionField[] | null;
    },
  ) {
    if (dto.salaryMin < MIN_RECRUITER_STIPEND_INR) {
      throw new BadRequestException(
        `Minimum stipend / salary offered must be at least ₹${MIN_RECRUITER_STIPEND_INR.toLocaleString('en-IN')}.`,
      );
    }

    const recruiter = await this.getRecruiterUser(userId);
    const resolvedCompany = dto.companyName?.trim() || recruiter.companyName || 'Startup';

    const source =
      (await this.prisma.jobSource.findFirst({ where: { sourceType: 'MANUAL' } })) ??
      (await this.prisma.jobSource.create({
        data: { name: 'MANUAL', sourceType: 'MANUAL', isActive: true },
      }));

    const parsedExpires = parseDeadlineDate(dto.expiresAt) ?? new Date(Date.now() + 30 * 86400_000);
    const webBase = (process.env.NEXT_PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const appUrl =
      dto.applicationMode === 'EXTERNAL_PORTAL' && dto.applicationUrl?.trim()
        ? dto.applicationUrl.trim()
        : `${webBase}/job-board?apply=${Date.now()}`;

    const questions = Array.isArray(dto.customQuestions) ? dto.customQuestions : [];

    return this.prisma.job.create({
      data: {
        sourceId: source.id,
        recruiterUserId: recruiter.id,
        companyName: resolvedCompany,
        title: dto.title.trim(),
        description: dto.description.trim(),
        location: dto.location?.trim() || null,
        employmentType: dto.employmentType?.trim() || 'Internship',
        ...jobLevelData({ title: dto.title, description: dto.description, employmentType: dto.employmentType?.trim() || 'Internship' }),
        workMode: dto.workMode?.trim() || 'Hybrid',
        salaryMin: dto.salaryMin,
        salaryMax: dto.salaryMax ?? null,
        currency: dto.currency || 'INR',
        applicationMode: dto.applicationMode,
        applicationUrl: appUrl,
        atsPlatform: 'RECRUITER_DIRECT',
        syncGroup: 'Recruiter Direct',
        approvalStatus: 'PENDING_APPROVAL',
        postedAt: new Date(),
        expiresAt: parsedExpires,
        isBoardActive: false,
        customQuestions: questions as unknown as Prisma.InputJsonValue,
        metadata: {
          postedByRecruiterEmail: recruiter.email,
          companyDomain: recruiter.companyDomain,
        },
      },
      include: {
        _count: { select: { applications: true } },
      },
    });
  }

  private async verifyJobOwnership(userId: string, jobId: string) {
    const recruiter = await this.getRecruiterUser(userId);
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: { recruiter: { select: { companyDomain: true } } },
    });
    if (!job) throw new NotFoundException('Job posting not found');

    const sameDomain =
      recruiter.companyDomain &&
      job.recruiter?.companyDomain &&
      recruiter.companyDomain === job.recruiter.companyDomain;

    if (recruiter.role !== 'ADMIN' && job.recruiterUserId !== recruiter.id && !sameDomain) {
      throw new ForbiddenException('You can only manage jobs posted by your company.');
    }
    return { job, actorRole: recruiter.role };
  }

  private assertJobApprovedForRecruiter(
    job: { approvalStatus?: string | null },
    actorRole: string,
  ) {
    if (actorRole !== 'ADMIN' && job.approvalStatus !== 'APPROVED') {
      throw new ForbiddenException(
        'This job is awaiting Admin approval (or was rejected). Deletion, live changes, and applicant access are enabled only after Admin approves the job on the Job Board.',
      );
    }
  }

  async updateJob(
    userId: string,
    jobId: string,
    dto: {
      title?: string;
      companyName?: string;
      description?: string;
      location?: string | null;
      employmentType?: string | null;
      workMode?: string | null;
      salaryMin?: number;
      salaryMax?: number | null;
      isBoardActive?: boolean;
      applicationMode?: 'OUR_PLATFORM' | 'EXTERNAL_PORTAL';
      applicationUrl?: string | null;
      expiresAt?: string | null;
      customQuestions?: CustomQuestionField[] | null;
    },
  ) {
    const { job, actorRole } = await this.verifyJobOwnership(userId, jobId);
    this.assertJobApprovedForRecruiter(job, actorRole);
    if (dto.salaryMin !== undefined && dto.salaryMin < MIN_RECRUITER_STIPEND_INR) {
      throw new BadRequestException(
        `Minimum stipend / salary must be at least ₹${MIN_RECRUITER_STIPEND_INR.toLocaleString('en-IN')}.`,
      );
    }

    const parsedExpires =
      dto.expiresAt !== undefined
        ? dto.expiresAt
          ? parseDeadlineDate(dto.expiresAt)
          : null
        : undefined;

    return this.prisma.job.update({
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
        ...(dto.isBoardActive !== undefined ? { isBoardActive: dto.isBoardActive } : {}),
        ...(dto.applicationMode !== undefined ? { applicationMode: dto.applicationMode } : {}),
        ...(dto.applicationUrl !== undefined && dto.applicationUrl
          ? { applicationUrl: dto.applicationUrl }
          : {}),
        ...(parsedExpires !== undefined ? { expiresAt: parsedExpires } : {}),
        ...(dto.customQuestions !== undefined
          ? { customQuestions: (dto.customQuestions ?? []) as unknown as Prisma.InputJsonValue }
          : {}),
      },
      include: {
        _count: { select: { applications: true } },
      },
    });
  }

  async deleteJob(userId: string, jobId: string) {
    const { job, actorRole } = await this.verifyJobOwnership(userId, jobId);
    this.assertJobApprovedForRecruiter(job, actorRole);
    await this.prisma.job.delete({ where: { id: jobId } });
    return { deleted: true, id: jobId };
  }

  async getJobApplicants(userId: string, jobId: string) {
    const { job, actorRole } = await this.verifyJobOwnership(userId, jobId);
    this.assertJobApprovedForRecruiter(job, actorRole);
    const applications = await this.prisma.application.findMany({
      where: { jobId },
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, email: true, displayName: true } },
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
            expectedSalary: true,
            noticePeriod: true,
            profileSkills: { include: { skill: { select: { name: true } } } },
            educations: { take: 2 },
            experiences: { take: 3 },
          },
        },
        resume: {
          select: { id: true, fileName: true, fileType: true },
        },
        answers: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            question: true,
            questionType: true,
            answer: true,
            createdAt: true,
          },
        },
      },
    });

    const statusCounts: Record<string, number> = {};
    const skillFreq = new Map<string, number>();
    let totalScore = 0;

    const enrichedApplications = applications.map((app) => {
      statusCounts[app.status] = (statusCounts[app.status] ?? 0) + 1;
      const candSkills = (app.profile.profileSkills ?? []).map((ps) => ps.skill.name);
      for (const s of candSkills) {
        skillFreq.set(s, (skillFreq.get(s) ?? 0) + 1);
      }

      const analysis = computeCandidateAnalysis(job, candSkills, app.profile);
      totalScore += analysis.matchScore;

      return {
        ...app,
        analysis,
      };
    });

    const totalApplicants = enrichedApplications.length;
    const avgMatchScore = totalApplicants > 0 ? Math.round(totalScore / totalApplicants) : 0;
    const topApplicantSkills = Array.from(skillFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, count]) => ({ name, count }));

    return {
      job,
      analytics: {
        totalApplicants,
        avgMatchScore,
        statusCounts,
        shortlistedCount: (statusCounts['SHORTLISTED'] ?? 0) + (statusCounts['INTERVIEW'] ?? 0) + (statusCounts['OFFER'] ?? 0),
        interviewCount: statusCounts['INTERVIEW'] ?? 0,
        offerCount: statusCounts['OFFER'] ?? 0,
        rejectedCount: statusCounts['REJECTED'] ?? 0,
        topApplicantSkills,
      },
      applications: enrichedApplications,
    };
  }

  async getAnalytics(userId: string) {
    const recruiter = await this.getRecruiterUser(userId);
    const companyWhere = this.buildCompanyRecruiterWhere(recruiter);
    const now = new Date();

    const jobs = await this.prisma.job.findMany({
      where: companyWhere,
      orderBy: { createdAt: 'desc' },
      include: {
        applications: {
          orderBy: { createdAt: 'desc' },
          include: {
            profile: {
              select: {
                fullName: true,
                email: true,
                location: true,
                currentDesignation: true,
                experienceYears: true,
                linkedinUrl: true,
                githubUrl: true,
                portfolioUrl: true,
                profileSkills: { include: { skill: { select: { name: true } } } },
              },
            },
            resume: { select: { id: true, fileName: true } },
            answers: { select: { id: true, question: true, questionType: true, answer: true } },
          },
        },
      },
    });

    const statusBreakdown: Record<string, number> = {
      APPLIED: 0,
      SHORTLISTED: 0,
      ASSESSMENT: 0,
      INTERVIEW: 0,
      OFFER: 0,
      REJECTED: 0,
    };
    const skillFreq = new Map<string, number>();
    let totalApplicants = 0;
    let totalScore = 0;
    let expSum = 0;
    let expCount = 0;

    const recentApplicants: Array<{
      applicationId: string;
      jobId: string;
      jobTitle: string;
      candidateName: string;
      candidateEmail: string | null;
      status: string;
      matchScore: number;
      skills: string[];
      answersCount: number;
      createdAt: Date;
    }> = [];

    const jobsBreakdown = jobs.map((job) => {
      const approved = job.approvalStatus === 'APPROVED';
      let jobScoreSum = 0;
      const perStatus: Record<string, number> = {};

      for (const app of approved ? job.applications : []) {
        totalApplicants += 1;
        statusBreakdown[app.status] = (statusBreakdown[app.status] ?? 0) + 1;
        perStatus[app.status] = (perStatus[app.status] ?? 0) + 1;

        const candSkills = (app.profile.profileSkills ?? []).map((ps) => ps.skill.name);
        for (const s of candSkills) {
          skillFreq.set(s, (skillFreq.get(s) ?? 0) + 1);
        }
        if (typeof app.profile.experienceYears === 'number') {
          expSum += app.profile.experienceYears;
          expCount += 1;
        }

        const analysis = computeCandidateAnalysis(job, candSkills, app.profile);
        totalScore += analysis.matchScore;
        jobScoreSum += analysis.matchScore;

        recentApplicants.push({
          applicationId: app.id,
          jobId: job.id,
          jobTitle: job.title,
          candidateName: app.profile.fullName,
          candidateEmail: app.profile.email,
          status: app.status,
          matchScore: analysis.matchScore,
          skills: candSkills.slice(0, 5),
          answersCount: app.answers.length,
          createdAt: app.createdAt,
        });
      }

      const count = approved ? job.applications.length : 0;
      return {
        id: job.id,
        title: job.title,
        companyName: job.companyName,
        approvalStatus: job.approvalStatus,
        applicationMode: job.applicationMode,
        salaryMin: job.salaryMin,
        customQuestionsCount: Array.isArray(job.customQuestions) ? job.customQuestions.length : 0,
        applicationsCount: count,
        shortlistedCount: (perStatus['SHORTLISTED'] ?? 0) + (perStatus['INTERVIEW'] ?? 0) + (perStatus['OFFER'] ?? 0),
        interviewCount: perStatus['INTERVIEW'] ?? 0,
        offerCount: perStatus['OFFER'] ?? 0,
        rejectedCount: perStatus['REJECTED'] ?? 0,
        avgMatchScore: count > 0 ? Math.round(jobScoreSum / count) : 0,
      };
    });

    recentApplicants.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const activeJobs = jobs.filter(
      (j) =>
        j.approvalStatus === 'APPROVED' &&
        j.isBoardActive &&
        (!j.expiresAt || j.expiresAt.getTime() > now.getTime()),
    ).length;
    const progressedCount =
      (statusBreakdown.SHORTLISTED ?? 0) +
      (statusBreakdown.ASSESSMENT ?? 0) +
      (statusBreakdown.INTERVIEW ?? 0) +
      (statusBreakdown.OFFER ?? 0);

    return {
      totalJobs: jobs.length,
      activeJobs,
      totalApplicants,
      avgMatchScore: totalApplicants > 0 ? Math.round(totalScore / totalApplicants) : 0,
      avgExperienceYears: expCount > 0 ? Number((expSum / expCount).toFixed(1)) : 0,
      shortlistRate: totalApplicants > 0 ? Math.round((progressedCount / totalApplicants) * 100) : 0,
      statusBreakdown,
      topCandidateSkills: Array.from(skillFreq.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([name, count]) => ({ name, count })),
      jobsBreakdown,
      recentApplicants: recentApplicants.slice(0, 15),
    };
  }

  async updateApplicantStatus(userId: string, applicationId: string, status: string) {
    const app = await this.prisma.application.findUnique({ where: { id: applicationId } });
    if (!app) throw new NotFoundException('Application not found');
    const { job, actorRole } = await this.verifyJobOwnership(userId, app.jobId);
    this.assertJobApprovedForRecruiter(job, actorRole);
    return this.prisma.application.update({
      where: { id: applicationId },
      data: { status: status as never },
    });
  }
}

@ApiTags('Recruiter')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RecruiterGuard)
@Controller('recruiter')
export class RecruiterController {
  constructor(private readonly recruiterService: RecruiterService) {}

  @Get('jobs')
  listJobs(
    @CurrentUser() user: AuthenticatedUser,
    @Query('scope') scope?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.recruiterService.listJobs(user.userId, {
      scope,
      q,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 15,
    });
  }

  @Get('analytics')
  getAnalytics(@CurrentUser() user: AuthenticatedUser) {
    return this.recruiterService.getAnalytics(user.userId);
  }

  @Post('jobs')
  postJob(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(recruiterPostJobSchema))
    body: {
      title: string;
      companyName?: string;
      description: string;
      location?: string | null;
      employmentType?: string | null;
      workMode?: string | null;
      salaryMin: number;
      salaryMax?: number | null;
      currency?: string;
      applicationMode: 'OUR_PLATFORM' | 'EXTERNAL_PORTAL';
      applicationUrl?: string | null;
      expiresAt?: string | null;
      customQuestions?: CustomQuestionField[] | null;
    },
  ) {
    return this.recruiterService.postJob(user.userId, body);
  }

  @Patch('jobs/:id')
  updateJob(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recruiterUpdateJobSchema))
    body: Record<string, unknown>,
  ) {
    return this.recruiterService.updateJob(user.userId, id, body);
  }

  @Delete('jobs/:id')
  deleteJob(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recruiterService.deleteJob(user.userId, id);
  }

  @Get('jobs/:id/applicants')
  getApplicants(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recruiterService.getJobApplicants(user.userId, id);
  }

  @Patch('applications/:id/status')
  updateApplicantStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateApplicationStatusSchema))
    body: { status: string },
  ) {
    return this.recruiterService.updateApplicantStatus(user.userId, id, body.status);
  }
}

@Module({
  imports: [JobsModule],
  controllers: [RecruiterController],
  providers: [RecruiterService, RecruiterGuard],
  exports: [RecruiterService],
})
export class RecruiterModule {}
