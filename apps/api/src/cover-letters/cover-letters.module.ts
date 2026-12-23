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
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CoverLetter } from '@prisma/client';
import type { Response } from 'express';
import { z } from 'zod';
import { AIModule, AIService } from '../ai/ai.module';
import { writeCoverLetter } from '../ai/quality/cover-letter-engine';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { guardAiOutput, sanitizeUntrusted } from '../common/ai-guard';
import { canUserAccessJob } from '../common/job-access';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.module';
import { RESUME_TEMPLATES, type ResumeTemplate, renderLetterDocx, renderLetterPdf } from '../resumes/resume-render';

const generateSchema = z
  .object({
    profileId: z.string().uuid().optional(),
    jobId: z.string().uuid().optional(),
    resumeId: z.string().uuid().optional(),
    // Needed when there is no saved job (pasted JD or a form on another site).
    companyName: z.string().trim().max(160).optional(),
    jobTitle: z.string().trim().max(200).optional(),
    jobDescription: z.string().max(20000).optional(),
    recruiterName: z.string().trim().max(120).optional(),
    variant: z.enum(['FULL', 'SHORT']).default('FULL'),
    angle: z.enum(['balanced', 'impact', 'story', 'concise']).default('balanced'),
    note: z.string().max(400).optional(),
  })
  .refine((v) => v.jobId || (v.companyName && v.jobTitle), { message: 'Provide a jobId, or both companyName and jobTitle.' });
type GenerateInput = z.infer<typeof generateSchema>;
const updateSchema = z.object({ text: z.string().trim().min(20).max(8000) });

@Injectable()
export class CoverLettersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AIService,
  ) {}

  list(userId: string, jobId?: string) {
    return this.prisma.coverLetter.findMany({
      where: { userId, ...(jobId ? { jobId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async get(userId: string, id: string) {
    const letter = await this.prisma.coverLetter.findFirst({ where: { id, userId } });
    if (!letter) throw new NotFoundException('Cover letter not found');
    return letter;
  }

  /** A double click or a client retry while the first request is running gets the same letter, not a second one. */
  private readonly running = new Map<string, Promise<CoverLetter>>();

  async generate(userId: string, input: GenerateInput) {
    const runKey = `${userId}:${JSON.stringify(input)}`;
    const current = this.running.get(runKey);
    if (current) return current;
    const run = this.writeLetter(userId, input).finally(() => this.running.delete(runKey));
    this.running.set(runKey, run);
    return run;
  }

  private async writeLetter(userId: string, input: GenerateInput): Promise<CoverLetter> {
    let companyName = input.companyName ? sanitizeUntrusted(input.companyName, 160).text : '';
    let jobTitle = input.jobTitle ? sanitizeUntrusted(input.jobTitle, 200).text : '';
    let jobDescription = input.jobDescription;
    // Independent reads run together. Facts come from the resume tailored for this job when there is one.
    const [job, tailored, profileId, recent] = await Promise.all([
      input.jobId
        ? this.prisma.job.findUnique({
            where: { id: input.jobId },
            select: { title: true, companyName: true, description: true, approvalStatus: true, recruiterUserId: true, metadata: true },
          })
        : null,
      input.jobId && !input.resumeId
        ? this.prisma.resume.findFirst({ where: { userId, kind: 'TAILORED', jobId: input.jobId }, orderBy: { createdAt: 'desc' }, select: { id: true } })
        : null,
      input.profileId ?? this.ai.getProfileForUser(userId).then((p) => p?.id ?? null),
      this.prisma.coverLetter.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 5, select: { text: true } }),
    ]);
    if (input.jobId) {
      if (!job || !canUserAccessJob(job, userId)) throw new NotFoundException('Job not found');
      companyName = job.companyName;
      jobTitle = job.title;
      jobDescription = job.description;
    }
    if (!profileId) throw new BadRequestException('Create your profile first so the letter can use your real details.');
    const ctx = await this.ai.loadWritingContext(userId, profileId, {
      resumeId: input.resumeId ?? tailored?.id,
      job: { title: jobTitle, company: companyName, description: jobDescription },
    });

    let out;
    try {
      out = await writeCoverLetter(
        {
          company: companyName,
          jobTitle,
          jobDescription,
          recruiterName: input.recruiterName ? sanitizeUntrusted(input.recruiterName, 120).text : undefined,
          variant: input.variant,
          angle: input.angle,
          note: input.note,
          recentLetters: recent.map((r) => r.text),
        },
        { provider: ctx.provider, bank: ctx.bank, profile: ctx.profile, useJudge: process.env.AI_JUDGE_COVER_LETTER === '1' },
      );
    } catch {
      throw new ServiceUnavailableException('AI is unavailable right now. Check your API key in Settings and try again.');
    }
    if (!out) {
      throw new ServiceUnavailableException(
        ctx.provider.providerName === 'mock'
          ? 'Add an AI API key in Settings to write cover letters.'
          : 'Could not write a cover letter that stays within your real experience. Add more detail to your profile/resume, or try a different angle.',
      );
    }
    const allowedUrls = [ctx.profile.linkedinUrl, ctx.profile.githubUrl, ctx.profile.portfolioUrl].filter((u): u is string => Boolean(u));
    const text = guardAiOutput(out.text, { allowedUrls, maxLen: 8000 });
    if (!text) throw new ServiceUnavailableException('The generated letter was blocked by the safety filter. Please try again.');

    const saved = await this.prisma.coverLetter.create({
      data: {
        userId,
        profileId: ctx.profile.id,
        jobId: input.jobId ?? null,
        resumeId: input.resumeId ?? tailored?.id ?? null,
        companyName,
        jobTitle,
        variant: input.variant,
        tone: ctx.profile.preferences?.writing?.voice ?? null,
        text,
        originalText: text,
        quality: out.quality as never,
      },
    });
    void this.prisma.aiGeneration
      .create({
        data: {
          userId,
          provider: ctx.provider.providerName,
          model: ctx.provider.modelName,
          taskType: 'COVER_LETTER',
          inputMetadata: { jobId: input.jobId ?? null, variant: input.variant, angle: input.angle, quality: out.quality } as never,
          output: { coverLetterId: saved.id, words: text.split(/\s+/).length } as never,
        },
      })
      .catch(() => undefined);
    return saved;
  }

  /** The user's edits are kept; originalText stays so quality (edit ratio) can be measured. */
  async update(userId: string, id: string, text: string) {
    const letter = await this.get(userId, id);
    const clean = guardAiOutput(text, { maxLen: 8000 });
    if (!clean) throw new BadRequestException('Letter text was rejected by the safety filter.');
    const updated = await this.prisma.coverLetter.update({
      where: { id },
      data: { text: clean, edited: clean !== letter.originalText, version: { increment: 1 } },
    });
    await this.ai.recordFeedback(userId, { kind: 'cover_letter', action: clean === letter.originalText ? 'accepted' : 'edited', refId: id, original: letter.originalText, final: clean }).catch(() => undefined);
    return updated;
  }

  async remove(userId: string, id: string) {
    await this.prisma.coverLetter.deleteMany({ where: { id, userId } });
    return { ok: true };
  }

  async export(userId: string, id: string, format: 'pdf' | 'docx', template?: ResumeTemplate) {
    const letter = await this.get(userId, id);
    // The profile may have been deleted since: fall back to the default one so the letter still carries a name.
    const profile = (await this.ai.getProfileForUser(userId, letter.profileId)) ?? (letter.profileId ? await this.ai.getProfileForUser(userId) : null);
    const contact = [profile?.email, profile?.phone, profile?.location].filter(Boolean).join('  |  ');
    const doc = { name: profile?.fullName ?? '', contact, text: letter.text };
    const base = `${(profile?.fullName ?? 'cover-letter').replace(/[^a-zA-Z0-9]+/g, '_')}_${letter.companyName.replace(/[^a-zA-Z0-9]+/g, '_')}_cover_letter`.slice(0, 90);
    if (format === 'docx') {
      return { buffer: await renderLetterDocx(doc, { template }), fileName: `${base}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
    }
    return { buffer: renderLetterPdf(doc, { template }), fileName: `${base}.pdf`, mime: 'application/pdf' };
  }
}

@ApiTags('Cover letters')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('cover-letters')
export class CoverLettersController {
  constructor(private readonly letters: CoverLettersService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query('jobId') jobId?: string) {
    return this.letters.list(user.userId, jobId && /^[0-9a-f-]{36}$/i.test(jobId) ? jobId : undefined);
  }

  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Post('generate')
  generate(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(generateSchema)) body: GenerateInput) {
    return this.letters.generate(user.userId, body);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.letters.get(user.userId, id);
  }

  @Get(':id/export')
  async exportLetter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
    @Query('format') format?: string,
    @Query('template') template?: string,
  ) {
    const tpl = RESUME_TEMPLATES.includes(template as ResumeTemplate) ? (template as ResumeTemplate) : undefined;
    const out = await this.letters.export(user.userId, id, format === 'docx' ? 'docx' : 'pdf', tpl);
    res.setHeader('Content-Type', out.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${out.fileName.replace(/[\r\n"]/g, '')}"`);
    res.send(out.buffer);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(updateSchema)) body: { text: string }) {
    return this.letters.update(user.userId, id, body.text);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.letters.remove(user.userId, id);
  }
}

@Module({
  imports: [AIModule],
  controllers: [CoverLettersController],
  providers: [CoverLettersService],
  exports: [CoverLettersService],
})
export class CoverLettersModule {}
