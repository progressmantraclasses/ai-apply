import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Query,
  ServiceUnavailableException,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import * as path from 'path';
import {
  ALLOWED_RESUME_EXTENSIONS,
  ALLOWED_RESUME_MIME_TYPES,
  FREE_DAILY_TAILOR_LIMIT,
  hasUnlimitedTailorPlan,
} from '@applypilot/config';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { PrismaService } from '../prisma/prisma.module';
import { QueueService } from '../queue/queue.module';
import { LocalStorageService } from '../storage/storage.module';
import { AIModule, AIService } from '../ai/ai.module';
import { ResumeParserService, mergeAiResume } from './resume-parser.service';
import { buildResumeChecklist, generateSuggestions } from './resume-advisor';
import { RESUME_TEMPLATES, type ResumeTemplate, renderResumeDocx, renderResumePdf, resumeToText } from './resume-render';
import { scoreAts } from './ats-score';
import { tailorResume } from './resume-tailor';
import type { ParsedResumeData, PlanCode, TailorQuotaDto } from '@applypilot/shared-types';

@Injectable()
export class ResumesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: LocalStorageService,
    private readonly parser: ResumeParserService,
    private readonly queueService: QueueService,
    private readonly ai: AIService,
  ) {}

  private readonly logger = new Logger(ResumesService.name);

  async list(userId: string) {
    return this.prisma.resume.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async getById(userId: string, id: string) {
    const resume = await this.prisma.resume.findFirst({ where: { id, userId } });
    if (!resume) throw new NotFoundException('Resume not found');
    return resume;
  }

  async upload(
    userId: string,
    file: Express.Multer.File,
    options: { profileId?: string; isDefault?: boolean },
  ) {
    if (!file) throw new BadRequestException('Resume file is required');

    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExt = (ALLOWED_RESUME_EXTENSIONS as readonly string[]).includes(ext);

    if (!allowedExt) {
      throw new BadRequestException('Only PDF and DOCX resume files are supported');
    }
    // The name and MIME type come from the client and can lie: check the file's real signature too.
    const head = file.buffer?.subarray(0, 5).toString('latin1') ?? '';
    const isPdf = head.startsWith('%PDF-');
    const isZip = head.startsWith('PK\u0003\u0004'); // .docx is a zip container
    if ((ext === '.pdf' && !isPdf) || (ext === '.docx' && !isZip)) {
      throw new BadRequestException('The file content does not match its type. Upload a real PDF or DOCX.');
    }

    const maxBytes = Number(process.env.MAX_RESUME_SIZE_MB || 10) * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new BadRequestException(`Resume exceeds maximum size of ${process.env.MAX_RESUME_SIZE_MB || 10}MB`);
    }

    if (options.profileId) {
      const profile = await this.prisma.candidateProfile.findFirst({
        where: { id: options.profileId, userId },
      });
      if (!profile) throw new BadRequestException('Invalid profileId');
    }

    const stored = await this.storage.save(file.buffer, file.originalname, `resumes/${userId}`);
    const fileType = ext === '.docx' ? 'docx' : 'pdf';

    const existingCount = await this.prisma.resume.count({ where: { userId } });
    const shouldBeDefault = options.isDefault ?? existingCount === 0;

    const resume = await this.prisma.$transaction(async (tx) => {
      if (shouldBeDefault) {
        await tx.resume.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.resume.create({
        data: {
          userId,
          profileId: options.profileId || null,
          fileName: file.originalname,
          storagePath: stored.storagePath,
          fileType,
          fileSize: stored.size,
          parseStatus: 'PENDING',
          isDefault: shouldBeDefault,
        },
      });
    });

    await this.queueService.enqueueResumeParse(resume.id, userId);
    return this.parseResume(userId, resume.id);
  }

  private safeName(...parts: Array<string | null | undefined>): string {
    const base = parts.filter(Boolean).join('-').replace(/\.[a-z]+$/i, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return `${base.slice(0, 80) || 'resume'}.pdf`;
  }

  private async saveDerived(
    userId: string,
    parent: { id: string; profileId: string | null },
    data: ParsedResumeData,
    meta: { kind: 'TAILORED' | 'GENERATED'; fileName: string; jobId?: string; template?: ResumeTemplate; maxPages?: number },
  ) {
    const pdf = renderResumePdf(data, { template: meta.template, maxPages: meta.maxPages });
    const stored = await this.storage.save(pdf, meta.fileName, `resumes/${userId}`);
    const version =
      (await this.prisma.resume.count({ where: { userId, parentResumeId: parent.id, jobId: meta.jobId ?? null, kind: meta.kind } })) + 1;
    return this.prisma.resume.create({
      data: {
        userId,
        profileId: parent.profileId,
        fileName: meta.fileName,
        storagePath: stored.storagePath,
        fileType: 'pdf',
        fileSize: stored.size,
        parsedText: resumeToText(data),
        parsedData: data as unknown as Prisma.InputJsonValue,
        parseStatus: 'COMPLETED',
        isDefault: false,
        kind: meta.kind,
        parentResumeId: parent.id,
        jobId: meta.jobId ?? null,
        version,
      },
    });
  }

  async getTailorQuota(userId: string): Promise<TailorQuotaDto> {
    const now = new Date();
    const activeSub = await this.prisma.subscription.findFirst({
      where: { userId, status: 'ACTIVE', endsAt: { gt: now } },
      orderBy: { endsAt: 'desc' },
      select: { planCode: true },
    });
    const planCode = (activeSub?.planCode ?? 'FREE') as PlanCode;
    const isUnlimited = hasUnlimitedTailorPlan(planCode);
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const usedToday = await this.prisma.resume.count({
      where: {
        userId,
        kind: 'TAILORED',
        createdAt: { gte: dayStart },
      },
    });
    const dailyLimit = isUnlimited ? null : FREE_DAILY_TAILOR_LIMIT;
    const remaining = isUnlimited ? null : Math.max(0, FREE_DAILY_TAILOR_LIMIT - usedToday);
    return {
      planCode,
      isUnlimited,
      usedToday,
      dailyLimit,
      remaining,
      upgradeRequired: !isUnlimited && usedToday >= FREE_DAILY_TAILOR_LIMIT,
    };
  }

  /** Rewrite this resume for one job (facts stay fixed), render it to PDF and save it as a new resume version. */
  async tailor(userId: string, id: string, jobId: string, opts: { template?: ResumeTemplate } = {}) {
    const quota = await this.getTailorQuota(userId);
    if (quota.upgradeRequired) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'TAILOR_DAILY_LIMIT_REACHED',
        message: `Daily limit of ${FREE_DAILY_TAILOR_LIMIT} customized resumes reached on your ${quota.planCode} plan. Use your normal resume or upgrade to Pro/Max for unlimited customized resumes.`,
        quota,
      });
    }
    const resume = await this.getById(userId, id);
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data?.experiences && !data?.projects) throw new BadRequestException('Parse this resume first (no structured data yet).');
    const job = await this.prisma.job.findUnique({ where: { id: jobId }, select: { title: true, companyName: true, description: true } });
    if (!job) throw new NotFoundException('Job not found');
    const provider = await this.ai.getProviderForUser(userId);
    const profile = await this.ai.getProfileForUser(userId, resume.profileId);
    let result;
    try {
      result = await tailorResume(
        provider,
        { ...data, skills: data.skills ?? [], experiences: data.experiences ?? [], educations: data.educations ?? [] },
        { title: job.title, company: job.companyName, description: job.description },
        { profile },
      );
    } catch (err) {
      this.logger.warn(`tailor failed: ${err instanceof Error ? err.message : String(err)}`);
      throw new ServiceUnavailableException('AI is unavailable right now. Add or check an API key in Settings and try again.');
    }
    const saved = await this.saveDerived(userId, resume, result.data, {
      kind: 'TAILORED',
      fileName: this.safeName(data.fullName, job.companyName, job.title),
      jobId,
      template: opts.template,
      maxPages: (result.data.experiences?.length ?? 0) > 3 ? 2 : 1,
    });
    const updatedQuota = await this.getTailorQuota(userId);
    return {
      resume: saved,
      changes: result.changes,
      rejected: result.rejected,
      provider: result.provider,
      model: result.model,
      ats: result.ats ? { before: result.ats.before.score, after: result.ats.after.score, report: result.ats.after } : undefined,
      quota: updatedQuota,
    };
  }

  /** ATS-style estimate for a resume, optionally against one job. No AI call: deterministic and explained. */
  async atsScore(userId: string, id: string, jobId?: string) {
    const resume = await this.getById(userId, id);
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data) throw new BadRequestException('Parse this resume first (no structured data yet).');
    const job = jobId ? await this.prisma.job.findUnique({ where: { id: jobId }, select: { title: true, description: true } }) : null;
    if (jobId && !job) throw new NotFoundException('Job not found');
    return scoreAts({ ...data, skills: data.skills ?? [], experiences: data.experiences ?? [], educations: data.educations ?? [] }, job?.description, job?.title);
  }

  /** Re-render a resume's structured data as PDF or DOCX in one of the templates (no AI involved). */
  async exportResume(userId: string, id: string, opts: { format: 'pdf' | 'docx'; template?: ResumeTemplate; maxPages?: number }) {
    const resume = await this.getById(userId, id);
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data) throw new BadRequestException('Parse this resume first (no structured data yet).');
    const full = { ...data, skills: data.skills ?? [], experiences: data.experiences ?? [], educations: data.educations ?? [] };
    const base = this.safeName(data.fullName, 'resume').replace(/\.pdf$/, '');
    if (opts.format === 'docx') {
      return { buffer: await renderResumeDocx(full, { template: opts.template }), fileName: `${base}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
    }
    return { buffer: renderResumePdf(full, { template: opts.template, maxPages: opts.maxPages }), fileName: `${base}.pdf`, mime: 'application/pdf' };
  }

  /** Render a clean, ATS-friendly PDF from this resume's parsed data (no AI involved). */
  async generate(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    const data = resume.parsedData as unknown as ParsedResumeData | null;
    if (!data) throw new BadRequestException('Parse this resume first (no structured data yet).');
    return this.saveDerived(userId, resume, { ...data, skills: data.skills ?? [], experiences: data.experiences ?? [], educations: data.educations ?? [] }, {
      kind: 'GENERATED',
      fileName: this.safeName(data.fullName, 'resume'),
    });
  }

  /** Resume audit (always) + AI suggestions (when a provider works). Optionally compared against a job's JD. */
  async suggest(userId: string, id: string, jobId?: string) {
    const resume = await this.getById(userId, id);
    const data = (resume.parsedData ?? null) as Partial<ParsedResumeData> | null;
    if (!data) throw new BadRequestException('Parse this resume first (no structured data yet).');
    const job = jobId
      ? await this.prisma.job.findUnique({ where: { id: jobId }, select: { title: true, companyName: true, description: true } })
      : null;
    if (jobId && !job) throw new NotFoundException('Job not found');
    const checklist = buildResumeChecklist(data, job?.description);
    const provider = await this.ai.getProviderForUser(userId);
    const ai = await generateSuggestions(provider, data, checklist, job ? { title: job.title, company: job.companyName, description: job.description } : undefined);
    return { resumeId: resume.id, jobId: jobId ?? null, checklist, suggestions: ai?.suggestions ?? null, aiUsed: Boolean(ai), provider: ai?.provider ?? null, model: ai?.model ?? null };
  }

  async parseResume(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    await this.prisma.resume.update({
      where: { id: resume.id },
      data: { parseStatus: 'PROCESSING' },
    });

    try {
      const buffer = await this.storage.read(resume.storagePath);
      const parsedText = await this.parser.extractText(buffer, resume.fileType);
      const rules = this.parser.parseStructuredText(parsedText);
      // The LLM reads company / role / dates / descriptions far better than rules; its answer is verified against
      // the resume text and merged. Any failure (no key, rate limit, bad JSON) keeps the rule-based result.
      let parsedData = mergeAiResume(rules, null, parsedText);
      try {
        const aiResult = await this.ai.parseResume(userId, parsedText);
        parsedData = mergeAiResume(rules, aiResult, parsedText);
      } catch (err) {
        this.logger.warn(`AI resume parsing failed, using rule-based parse: ${err instanceof Error ? err.message : String(err)}`);
      }

      return await this.prisma.resume.update({
        where: { id: resume.id },
        data: {
          parsedText,
          parsedData: parsedData as unknown as Prisma.InputJsonValue,
          parseStatus: 'COMPLETED',
        },
      });
    } catch (err) {
      await this.prisma.resume.update({
        where: { id: resume.id },
        data: { parseStatus: 'FAILED' },
      });
      throw err;
    }
  }

  async updateMeta(
    userId: string,
    id: string,
    dto: { isDefault?: boolean; profileId?: string | null; fileName?: string },
  ) {
    await this.getById(userId, id);

    if (dto.profileId) {
      const profile = await this.prisma.candidateProfile.findFirst({
        where: { id: dto.profileId, userId },
      });
      if (!profile) throw new BadRequestException('Invalid profileId');
    }

    const cleanFileName = dto.fileName?.trim();

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.resume.updateMany({
          where: { userId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }
      return tx.resume.update({
        where: { id },
        data: {
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.profileId !== undefined ? { profileId: dto.profileId } : {}),
          ...(cleanFileName ? { fileName: cleanFileName } : {}),
        },
      });
    });
  }

  async getFileBuffer(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    const buffer = await this.storage.read(resume.storagePath);
    return { resume, buffer };
  }

  async remove(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    await this.prisma.resume.delete({ where: { id: resume.id } });
    await this.storage.delete(resume.storagePath);
    return { deleted: true };
  }
}

@ApiTags('Resumes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('resumes')
export class ResumesController {
  constructor(private readonly resumesService: ResumesService) {}

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 15 * 1024 * 1024 },
    }),
  )
  upload(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { profileId?: string; isDefault?: string },
  ) {
    return this.resumesService.upload(user.userId, file, {
      profileId: body?.profileId || undefined,
      isDefault: body?.isDefault === 'true',
    });
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.resumesService.list(user.userId);
  }

  @Get('tailor-quota')
  tailorQuota(@CurrentUser() user: AuthenticatedUser) {
    return this.resumesService.getTailorQuota(user.userId);
  }

  @Get(':id/ats')
  ats(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Query('jobId') jobId?: string) {
    const safe = jobId && /^[0-9a-f-]{36}$/i.test(jobId) ? jobId : undefined;
    return this.resumesService.atsScore(user.userId, id, safe);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get(':id/export')
  async exportFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
    @Query('format') format?: string,
    @Query('template') template?: string,
    @Query('maxPages') maxPages?: string,
  ) {
    const tpl = RESUME_TEMPLATES.includes(template as ResumeTemplate) ? (template as ResumeTemplate) : undefined;
    const pages = Number(maxPages);
    const out = await this.resumesService.exportResume(user.userId, id, {
      format: format === 'docx' ? 'docx' : 'pdf',
      template: tpl,
      maxPages: pages === 1 || pages === 2 ? pages : undefined,
    });
    res.setHeader('Content-Type', out.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${out.fileName.replace(/[\r\n"]/g, '')}"`);
    res.send(out.buffer);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.getById(user.userId, id);
  }

  @Get(':id/file')
  async downloadFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
    @Query('download') download?: string,
  ) {
    const { resume, buffer } = await this.resumesService.getFileBuffer(user.userId, id);
    const mime =
      resume.fileType === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${resume.fileName.replace(/[\r\n"]/g, '')}"`);
    res.send(buffer);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { isDefault?: boolean; profileId?: string | null; fileName?: string },
  ) {
    return this.resumesService.updateMeta(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.remove(user.userId, id);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post(':id/suggestions')
  suggestions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { jobId?: string },
  ) {
    const jobId = body?.jobId && /^[0-9a-f-]{36}$/i.test(body.jobId) ? body.jobId : undefined;
    return this.resumesService.suggest(user.userId, id, jobId);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':id/tailor')
  tailor(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { jobId?: string; template?: string }) {
    if (!body?.jobId || !/^[0-9a-f-]{36}$/i.test(body.jobId)) throw new BadRequestException('jobId is required');
    const template = RESUME_TEMPLATES.includes(body.template as ResumeTemplate) ? (body.template as ResumeTemplate) : undefined;
    return this.resumesService.tailor(user.userId, id, body.jobId, { template });
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post(':id/generate')
  generate(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.generate(user.userId, id);
  }

  @Post(':id/parse')
  parse(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.parseResume(user.userId, id);
  }
}

@Module({
  imports: [AIModule],
  controllers: [ResumesController],
  providers: [ResumesService, ResumeParserService],
  exports: [ResumesService, ResumeParserService],
})
export class ResumesModule {}
