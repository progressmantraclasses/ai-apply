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
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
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
import { PrismaService } from '../prisma/prisma.module';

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

  async listJobs(
    userId: string,
    params: { scope?: string; q?: string; page?: number; limit?: number },
  ) {
    const recruiter = await this.getRecruiterUser(userId);
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(50, Math.max(5, Number(params.limit || 15)));
    const q = params.q?.trim();
    const now = new Date();

    let scopeWhere: Prisma.JobWhereInput;
    if (params.scope === 'ALL_BOARD') {
      scopeWhere = {
        isBoardActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      };
    } else if (recruiter.companyDomain) {
      scopeWhere = {
        OR: [
          { recruiterUserId: recruiter.id },
          { recruiter: { companyDomain: recruiter.companyDomain } },
        ],
      };
    } else {
      scopeWhere = { recruiterUserId: recruiter.id };
    }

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
      this.prisma.job.count({
        where: recruiter.companyDomain
          ? {
              OR: [
                { recruiterUserId: recruiter.id },
                { recruiter: { companyDomain: recruiter.companyDomain } },
              ],
            }
          : { recruiterUserId: recruiter.id },
      }),
      this.prisma.application.count({
        where: {
          job: recruiter.companyDomain
            ? {
                OR: [
                  { recruiterUserId: recruiter.id },
                  { recruiter: { companyDomain: recruiter.companyDomain } },
                ],
              }
            : { recruiterUserId: recruiter.id },
        },
      }),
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

    return this.prisma.job.create({
      data: {
        sourceId: source.id,
        recruiterUserId: recruiter.id,
        companyName: resolvedCompany,
        title: dto.title.trim(),
        description: dto.description.trim(),
        location: dto.location?.trim() || null,
        employmentType: dto.employmentType?.trim() || 'Internship',
        workMode: dto.workMode?.trim() || 'Hybrid',
        salaryMin: dto.salaryMin,
        salaryMax: dto.salaryMax ?? null,
        currency: dto.currency || 'INR',
        applicationMode: dto.applicationMode,
        applicationUrl: appUrl,
        atsPlatform: 'RECRUITER_DIRECT',
        postedAt: new Date(),
        expiresAt: parsedExpires,
        isBoardActive: parsedExpires.getTime() > Date.now(),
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
    return job;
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
    },
  ) {
    await this.verifyJobOwnership(userId, jobId);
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
      },
      include: {
        _count: { select: { applications: true } },
      },
    });
  }

  async deleteJob(userId: string, jobId: string) {
    await this.verifyJobOwnership(userId, jobId);
    await this.prisma.job.delete({ where: { id: jobId } });
    return { deleted: true, id: jobId };
  }

  async getJobApplicants(userId: string, jobId: string) {
    const job = await this.verifyJobOwnership(userId, jobId);
    const applications = await this.prisma.application.findMany({
      where: { jobId },
      orderBy: { createdAt: 'desc' },
      include: {
        profile: {
          select: {
            fullName: true,
            email: true,
            phone: true,
            location: true,
            linkedinUrl: true,
            githubUrl: true,
            currentDesignation: true,
            experienceYears: true,
            profileSkills: { include: { skill: { select: { name: true } } } },
          },
        },
        resume: {
          select: { id: true, fileName: true, fileType: true },
        },
      },
    });
    return { job, applications };
  }

  async updateApplicantStatus(userId: string, applicationId: string, status: string) {
    const app = await this.prisma.application.findUnique({ where: { id: applicationId } });
    if (!app) throw new NotFoundException('Application not found');
    await this.verifyJobOwnership(userId, app.jobId);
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
    },
  ) {
    return this.recruiterService.postJob(user.userId, body);
  }

  @Patch('jobs/:id')
  updateJob(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(recruiterUpdateJobSchema))
    body: Record<string, unknown>,
  ) {
    return this.recruiterService.updateJob(user.userId, id, body);
  }

  @Delete('jobs/:id')
  deleteJob(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.recruiterService.deleteJob(user.userId, id);
  }

  @Get('jobs/:id/applicants')
  getApplicants(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.recruiterService.getJobApplicants(user.userId, id);
  }

  @Patch('applications/:id/status')
  updateApplicantStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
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
