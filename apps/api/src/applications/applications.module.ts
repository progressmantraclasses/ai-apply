import {
  BadRequestException,
  Body,
  Controller,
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
import { ApplicationStatus, Prisma } from '@prisma/client';
import {
  createApplicationSchema,
  saveApplicationAnswersSchema,
  updateApplicationStatusSchema,
} from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.module';

@Injectable()
export class ApplicationsService {
  constructor(private readonly prisma: PrismaService) {}

  async overviewStats(userId: string) {
    const [totalJobs, totalMatched, apps, recentEvents] = await Promise.all([
      this.prisma.job.count(),
      this.prisma.jobMatch.count({ where: { userId } }),
      this.prisma.application.groupBy({
        by: ['status'],
        where: { userId },
        _count: { _all: true },
      }),
      this.prisma.applicationEvent.findMany({
        where: { application: { userId } },
        include: {
          application: {
            include: { job: { select: { title: true, companyName: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    const counts: Record<string, number> = {};
    for (const row of apps) {
      counts[row.status] = row._count._all;
    }

    return {
      totalJobsDiscovered: totalJobs,
      jobsMatched: totalMatched,
      applicationsSubmitted: counts['APPLIED'] ?? 0,
      interviews: counts['INTERVIEW'] ?? 0,
      offers: counts['OFFER'] ?? 0,
      statusBreakdown: counts,
      recentActivity: recentEvents,
    };
  }

  async list(
    userId: string,
    params: { status?: string; q?: string; page?: number; limit?: number },
  ) {
    const pageNum = Number(params.page);
    const page = Number.isFinite(pageNum) && pageNum >= 1 ? Math.min(Math.floor(pageNum), 1000) : 1;
    const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
    const where: Prisma.ApplicationWhereInput = {
      userId,
      ...(params.status ? { status: params.status as ApplicationStatus } : {}),
      ...(params.q
        ? {
            job: {
              OR: [
                { title: { contains: params.q, mode: 'insensitive' } },
                { companyName: { contains: params.q, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.application.findMany({
        where,
        include: {
          job: { include: { source: true } },
          resume: { select: { id: true, fileName: true, fileType: true } },
          answers: true,
        },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.application.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getById(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({
      where: { id, userId },
      include: {
        job: { include: { source: true } },
        resume: true,
        answers: { orderBy: { createdAt: 'asc' } },
        events: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!app) throw new NotFoundException('Application not found');
    return app;
  }

  async create(
    userId: string,
    dto: {
      jobId: string;
      profileId: string;
      resumeId?: string | null;
      status?: ApplicationStatus;
      notes?: string;
      followUpAt?: string | null;
    },
  ) {
    const [job, profile] = await Promise.all([
      this.prisma.job.findUnique({ where: { id: dto.jobId }, include: { source: true } }),
      this.prisma.candidateProfile.findFirst({ where: { id: dto.profileId, userId } }),
    ]);

    if (!job) throw new NotFoundException('Job not found');
    if (!profile) throw new BadRequestException('Candidate profile not found');

    if (dto.resumeId) {
      const resume = await this.prisma.resume.findFirst({ where: { id: dto.resumeId, userId } });
      if (!resume) throw new BadRequestException('Resume not found');
    }

    // Never mark APPLIED merely upon staging unless explicitly created as APPLIED via confirmed submission
    const initialStatus: ApplicationStatus =
      dto.status && dto.status !== 'APPLIED' ? dto.status : 'SAVED';

    try {
    return await this.prisma.$transaction(async (tx) => {
      const app = await tx.application.create({
        data: {
          userId,
          profileId: profile.id,
          jobId: job.id,
          resumeId: dto.resumeId ?? null,
          status: initialStatus,
          applicationUrl: job.applicationUrl,
          sourcePlatform: job.source.sourceType,
          notes: dto.notes ?? null,
          followUpAt: dto.followUpAt ? new Date(dto.followUpAt) : null,
        },
        include: { job: true, resume: true },
      });

      await tx.applicationEvent.create({
        data: {
          applicationId: app.id,
          eventType: 'APPLICATION_CREATED',
          eventData: { status: initialStatus, sourcePlatform: job.source.sourceType },
        },
      });

      return app;
    });
    } catch (err) {
      // Unique (userId, jobId): a double-click / retry returns the existing application instead of a 500.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.application.findFirst({
          where: { userId, jobId: job.id },
          include: { job: true, resume: true },
        });
        if (existing) return existing;
      }
      throw err;
    }
  }

  async updateStatus(
    userId: string,
    id: string,
    dto: {
      status: ApplicationStatus;
      notes?: string;
      followUpAt?: string | null;
      interviewDetails?: Record<string, unknown> | null;
      externalApplicationId?: string | null;
      explicitUserApproval?: boolean;
    },
  ) {
    const existing = await this.prisma.application.findFirst({
      where: { id, userId },
      include: { job: { select: { applicationMode: true, recruiterUserId: true } } },
    });
    if (!existing) throw new NotFoundException('Application not found');

    // On recruiter-managed platform jobs, candidates cannot self-assign recruiter pipeline outcomes.
    if (
      existing.job?.applicationMode === 'OUR_PLATFORM' &&
      existing.job.recruiterUserId &&
      dto.status !== existing.status &&
      dto.status !== 'WITHDRAWN'
    ) {
      throw new BadRequestException(
        'Status on platform-managed recruiter jobs is updated by the recruiter. You can withdraw your application or add notes.',
      );
    }

    const isBecomingApplied = dto.status === 'APPLIED' && existing.status !== 'APPLIED';

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.application.update({
        where: { id },
        data: {
          status: dto.status,
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.followUpAt !== undefined
            ? { followUpAt: dto.followUpAt ? new Date(dto.followUpAt) : null }
            : {}),
          ...(dto.interviewDetails !== undefined
            ? { interviewDetails: (dto.interviewDetails ?? {}) as Prisma.InputJsonValue }
            : {}),
          ...(dto.externalApplicationId !== undefined
            ? { externalApplicationId: dto.externalApplicationId }
            : {}),
          ...(isBecomingApplied ? { submittedAt: new Date() } : {}),
        },
        include: { job: true, resume: true },
      });

      await tx.applicationEvent.create({
        data: {
          applicationId: id,
          eventType: 'STATUS_CHANGED',
          eventData: {
            from: existing.status,
            to: dto.status,
            explicitUserApproval: Boolean(dto.explicitUserApproval),
            sourcePlatform: existing.sourcePlatform,
          },
        },
      });

      return updated;
    });
  }

  async getEvents(userId: string, id: string) {
    await this.getById(userId, id);
    return this.prisma.applicationEvent.findMany({
      where: { applicationId: id },
      orderBy: { createdAt: 'desc' },
    });
  }

  async saveAnswers(
    userId: string,
    id: string,
    answers: Array<{
      question: string;
      questionType: string;
      answer: string;
      generatedByAi: boolean;
      userApproved: boolean;
    }>,
  ) {
    await this.getById(userId, id);

    return this.prisma.$transaction(async (tx) => {
      const saved =
        answers.length > 0
          ? await tx.applicationAnswer.createManyAndReturn({
              data: answers.map((item) => ({
                applicationId: id,
                question: item.question,
                questionType: item.questionType,
                answer: item.answer,
                generatedByAi: item.generatedByAi,
                userApproved: item.userApproved,
              })),
            })
          : [];

      await tx.applicationEvent.create({
        data: {
          applicationId: id,
          eventType: 'ANSWERS_SAVED',
          eventData: { count: saved.length },
        },
      });

      return saved;
    });
  }
}

@ApiTags('Applications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Get('overview')
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.applicationsService.overviewStats(user.userId);
  }

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.applicationsService.list(user.userId, {
      status,
      q,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createApplicationSchema))
    body: {
      jobId: string;
      profileId: string;
      resumeId?: string | null;
      status?: ApplicationStatus;
      notes?: string;
      followUpAt?: string | null;
    },
  ) {
    return this.applicationsService.create(user.userId, body);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.applicationsService.getById(user.userId, id);
  }

  @Patch(':id/status')
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateApplicationStatusSchema))
    body: {
      status: ApplicationStatus;
      notes?: string;
      followUpAt?: string | null;
      interviewDetails?: Record<string, unknown> | null;
      externalApplicationId?: string | null;
      explicitUserApproval?: boolean;
    },
  ) {
    return this.applicationsService.updateStatus(user.userId, id, body);
  }

  @Get(':id/events')
  getEvents(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.applicationsService.getEvents(user.userId, id);
  }

  @Post(':id/answers')
  saveAnswers(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(saveApplicationAnswersSchema))
    body: {
      answers: Array<{
        question: string;
        questionType: string;
        answer: string;
        generatedByAi: boolean;
        userApproved: boolean;
      }>;
    },
  ) {
    return this.applicationsService.saveAnswers(user.userId, id, body.answers);
  }
}

@Module({
  controllers: [ApplicationsController],
  providers: [ApplicationsService],
  exports: [ApplicationsService],
})
export class ApplicationsModule {}
