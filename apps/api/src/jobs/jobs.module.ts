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
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JobSourceType, Prisma } from '@prisma/client';
import type { JobDetails } from '@applypilot/shared-types';
import { createJobSchema, importJobUrlSchema, syncJobsSchema } from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { JobSourcesModule, JobSourcesService } from '../job-sources/job-sources.module';
import { PrismaService } from '../prisma/prisma.module';

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSources: JobSourcesService,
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

  async upsertNormalizedJob(details: JobDetails) {
    const source = await this.ensureSource(details.sourcePlatform as JobSourceType);

    if (details.externalJobId) {
      return this.prisma.job.upsert({
        where: {
          sourceId_externalJobId: {
            sourceId: source.id,
            externalJobId: details.externalJobId,
          },
        },
        update: {
          companyName: details.companyName,
          title: details.title,
          description: details.description,
          location: details.location ?? null,
          employmentType: details.employmentType ?? null,
          workMode: details.workMode ?? null,
          salaryMin: details.salaryMin ?? null,
          salaryMax: details.salaryMax ?? null,
          currency: details.currency ?? null,
          applicationUrl: details.applicationUrl,
          metadata: (details.metadata ?? {}) as Prisma.InputJsonValue,
        },
        create: {
          sourceId: source.id,
          externalJobId: details.externalJobId,
          companyName: details.companyName,
          title: details.title,
          description: details.description,
          location: details.location ?? null,
          employmentType: details.employmentType ?? null,
          workMode: details.workMode ?? null,
          salaryMin: details.salaryMin ?? null,
          salaryMax: details.salaryMax ?? null,
          currency: details.currency ?? null,
          applicationUrl: details.applicationUrl,
          postedAt: details.postedAt ? new Date(details.postedAt) : new Date(),
          metadata: (details.metadata ?? {}) as Prisma.InputJsonValue,
        },
        include: { source: true },
      });
    }

    // Duplicate detection by applicationUrl when externalJobId is absent
    const existingByUrl = await this.prisma.job.findFirst({
      where: { applicationUrl: details.applicationUrl },
      include: { source: true },
    });
    if (existingByUrl) return existingByUrl;

    return this.prisma.job.create({
      data: {
        sourceId: source.id,
        companyName: details.companyName,
        title: details.title,
        description: details.description,
        location: details.location ?? null,
        employmentType: details.employmentType ?? null,
        workMode: details.workMode ?? null,
        salaryMin: details.salaryMin ?? null,
        salaryMax: details.salaryMax ?? null,
        currency: details.currency ?? null,
        applicationUrl: details.applicationUrl,
        postedAt: details.postedAt ? new Date(details.postedAt) : new Date(),
        metadata: (details.metadata ?? {}) as Prisma.InputJsonValue,
      },
      include: { source: true },
    });
  }

  async list(params: {
    q?: string;
    location?: string;
    sourceType?: string;
    workMode?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
    const where: Prisma.JobWhereInput = {
      ...(params.q
        ? {
            OR: [
              { title: { contains: params.q, mode: 'insensitive' } },
              { companyName: { contains: params.q, mode: 'insensitive' } },
              { description: { contains: params.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(params.location ? { location: { contains: params.location, mode: 'insensitive' } } : {}),
      ...(params.workMode ? { workMode: { contains: params.workMode, mode: 'insensitive' } } : {}),
      ...(params.sourceType ? { source: { sourceType: params.sourceType as JobSourceType } } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.job.findMany({
        where,
        include: { source: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.job.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getById(id: string) {
    const job = await this.prisma.job.findUnique({
      where: { id },
      include: { source: true },
    });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }

  async importUrl(url: string) {
    const normalized = await this.jobSources.importFromUrl(url);
    return this.upsertNormalizedJob(normalized);
  }

  async syncBoard(
    sourceType: 'GREENHOUSE' | 'LEVER' | 'ASHBY',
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
    @Query('workMode') workMode?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.jobsService.list({
      q,
      location,
      sourceType,
      workMode,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });
  }

  @Post()
  create(@Body(new ZodValidationPipe(createJobSchema)) body: Omit<JobDetails, 'sourcePlatform'> & { sourcePlatform?: JobSourceType }) {
    return this.jobsService.upsertNormalizedJob({
      ...body,
      sourcePlatform: (body.sourcePlatform ?? 'MANUAL') as JobDetails['sourcePlatform'],
    });
  }

  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.jobsService.getById(id);
  }

  @Post('search')
  search(
    @Body()
    body: {
      q?: string;
      location?: string;
      sourceType?: string;
      workMode?: string;
      page?: number;
      limit?: number;
    },
  ) {
    return this.jobsService.list(body);
  }

  @Post('import-url')
  importUrl(@Body(new ZodValidationPipe(importJobUrlSchema)) body: { url: string }) {
    return this.jobsService.importUrl(body.url);
  }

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
