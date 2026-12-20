import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { httpUrlSchema } from '@applypilot/validation';
import { SUPPORTED_ATS_PLATFORMS } from '@applypilot/config';
import { detectATSAdapter, getAdapterByPlatform, mapSemanticValue } from '@applypilot/ats-adapters';
import type { ATSPlatform, CandidateProfileDto, FormField } from '@applypilot/shared-types';
import { AIModule, AIService } from '../ai/ai.module';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { canUserAccessJob } from '../common/job-access';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { JobsModule, JobsService } from '../jobs/jobs.module';
import { PrismaService } from '../prisma/prisma.module';
import { ProfilesModule, ProfilesService } from '../profiles/profiles.module';

@Injectable()
export class ATSService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profilesService: ProfilesService,
    private readonly jobsService: JobsService,
    private readonly aiService: AIService,
  ) {}

  getSupported() {
    return SUPPORTED_ATS_PLATFORMS;
  }

  async detect(url: string) {
    const adapter = await detectATSAdapter(url);
    return {
      supported: Boolean(adapter),
      platform: adapter?.platform ?? 'UNKNOWN',
      displayName: adapter?.displayName ?? 'Unsupported / Custom ATS',
      supportsAutoSubmit: adapter?.supportsAutoSubmit ?? false,
    };
  }

  async extractJob(url: string) {
    return this.jobsService.importUrl(url);
  }

  async buildAutofillPlan(
    userId: string,
    input: {
      url: string;
      profileId?: string;
      resumeId?: string;
      fields?: FormField[];
      jobId?: string;
    },
  ) {
    await this.aiService.authorizeAutofill(userId, input.jobId);

    const adapter = await detectATSAdapter(input.url);
    const profiles = await this.profilesService.list(userId);
    const profile = (input.profileId
      ? profiles.find((p) => p.id === input.profileId)
      : profiles.find((p) => p.isDefault) ?? profiles[0]) as unknown as CandidateProfileDto | undefined;

    if (!profile) {
      throw new BadRequestException('No candidate profile found');
    }

    const resume = input.resumeId
      ? await this.prisma.resume.findFirst({ where: { id: input.resumeId, userId } })
      : await this.prisma.resume.findFirst({ where: { userId, isDefault: true } });

    const mappings = (input.fields ?? []).map((field) => {
      const value = mapSemanticValue(field.semanticKey, profile);
      if (field.type === 'file') {
        return {
          fieldId: field.id,
          label: field.label,
          value: resume ? resume.fileName : '',
          status: resume ? 'NEEDS_REVIEW' : 'MISSING_DATA',
        };
      }
      return {
        fieldId: field.id,
        label: field.label,
        value: value ?? '',
        status: value ? 'FILLED' : field.required ? 'MISSING_DATA' : 'NEEDS_REVIEW',
      };
    });

    const missingFields = mappings
      .filter((m) => m.status === 'MISSING_DATA')
      .map((m) => m.label);

    if (input.jobId) {
      await this.prisma.automationSession.create({
        data: {
          userId,
          jobId: input.jobId,
          platform: adapter?.platform ?? 'UNKNOWN',
          sessionStatus: 'FILLED',
          executionLog: { mappedCount: mappings.length, missingFields } as Prisma.InputJsonValue,
        },
      });
    }

    await this.jobsService
      .recordExtensionFill({
        jobId: input.jobId,
        url: input.url,
        atsPlatform: adapter?.platform ?? undefined,
        filledCount: mappings.filter((m) => m.status === 'FILLED').length,
        actorUserId: userId,
      })
      .catch(() => undefined);

    return {
      platform: adapter?.platform ?? 'UNKNOWN',
      profileId: profile.id,
      resumeId: resume?.id ?? null,
      resumeFileName: resume?.fileName ?? null,
      mappings,
      missingFields,
    };
  }

  validateFields(fields: Array<{ label: string; required: boolean; value?: string | boolean }>) {
    const missingRequiredFields = fields
      .filter((f) => f.required && (f.value === undefined || f.value === '' || f.value === false))
      .map((f) => f.label);
    return {
      valid: missingRequiredFields.length === 0,
      missingRequiredFields,
    };
  }

  async submit(
    userId: string,
    input: {
      applicationId?: string;
      jobId: string;
      profileId: string;
      resumeId?: string | null;
      platform: ATSPlatform;
      explicitUserApproval: boolean;
      externalApplicationId?: string;
    },
  ) {
    const settings = await this.prisma.userSetting.findUnique({ where: { userId } });
    const mode = settings?.automationMode ?? 'APPROVAL';
    const adapter = getAdapterByPlatform(input.platform);

    if (!input.explicitUserApproval) {
      throw new ForbiddenException('Explicit user approval is required before submission');
    }

    if (adapter && !adapter.supportsAutoSubmit) {
      throw new ForbiddenException(
        `${adapter.displayName} does not permit automated submission; user-directed manual submit is required.`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const job = await tx.job.findUnique({ where: { id: input.jobId } });
      if (!job || !canUserAccessJob(job, userId)) {
        throw new BadRequestException('Job not found');
      }

      const profile = await tx.candidateProfile.findFirst({
        where: { id: input.profileId, userId },
        select: { id: true },
      });
      if (!profile) {
        throw new ForbiddenException('Invalid candidate profile');
      }

      if (input.resumeId) {
        const resume = await tx.resume.findFirst({
          where: { id: input.resumeId, userId },
          select: { id: true },
        });
        if (!resume) {
          throw new ForbiddenException('Invalid resume');
        }
      }

      if (input.applicationId) {
        const ownedApp = await tx.application.findFirst({
          where: { id: input.applicationId, userId },
          select: { id: true },
        });
        if (!ownedApp) {
          throw new ForbiddenException('Application not found');
        }
      }

      const application = input.applicationId
        ? await tx.application.update({
            where: { id: input.applicationId },
            data: {
              status: 'APPLIED',
              submittedAt: new Date(),
              resumeId: input.resumeId ?? undefined,
              externalApplicationId: input.externalApplicationId ?? undefined,
            },
          })
        : await tx.application.upsert({
            where: { userId_jobId: { userId, jobId: input.jobId } },
            update: {
              status: 'APPLIED',
              profileId: input.profileId,
              submittedAt: new Date(),
              resumeId: input.resumeId ?? undefined,
              externalApplicationId: input.externalApplicationId ?? undefined,
            },
            create: {
              userId,
              profileId: input.profileId,
              jobId: input.jobId,
              resumeId: input.resumeId ?? null,
              status: 'APPLIED',
              applicationUrl: job.applicationUrl,
              sourcePlatform: input.platform,
              submittedAt: new Date(),
              externalApplicationId: input.externalApplicationId ?? null,
            },
          });

      await tx.applicationEvent.create({
        data: {
          applicationId: application.id,
          eventType: 'APPLICATION_SUBMITTED',
          eventData: {
            mode,
            platform: input.platform,
            explicitUserApproval: input.explicitUserApproval,
          },
        },
      });

      await tx.automationSession.create({
        data: {
          userId,
          jobId: input.jobId,
          applicationId: application.id,
          platform: input.platform,
          sessionStatus: 'SUBMITTED',
          completedAt: new Date(),
          executionLog: { mode, explicitUserApproval: true },
        },
      });

      return {
        submitted: true,
        mode,
        application,
      };
    });
  }
}

const urlBodySchema = z.object({ url: httpUrlSchema.refine((u) => u.length <= 2048, 'URL too long') });
const autofillFieldSchema = z.object({
  id: z.string().max(300),
  label: z.string().max(400),
  type: z.string().max(60),
  required: z.boolean().optional(),
  semanticKey: z.string().max(80).optional(),
  name: z.string().max(300).optional(),
  placeholder: z.string().max(300).optional(),
  options: z.array(z.string().max(300)).max(300).optional(),
});
const autofillSchema = z.object({
  url: httpUrlSchema.refine((u) => u.length <= 2048, 'URL too long'),
  profileId: z.string().uuid().optional(),
  resumeId: z.string().uuid().optional(),
  fields: z.array(autofillFieldSchema).max(300).optional(),
  jobId: z.string().uuid().optional(),
});
const validateSchema = z.object({
  fields: z
    .array(z.object({ label: z.string().max(400), required: z.boolean(), value: z.union([z.string().max(5000), z.boolean()]).optional() }))
    .max(300)
    .default([]),
});
const submitSchema = z.object({
  applicationId: z.string().uuid().optional(),
  jobId: z.string().uuid(),
  profileId: z.string().uuid(),
  resumeId: z.string().uuid().nullable().optional(),
  platform: z.string().max(40),
  explicitUserApproval: z.boolean(),
  externalApplicationId: z.string().max(200).optional(),
});


@ApiTags('ATS')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('ats')
export class ATSController {
  constructor(private readonly atsService: ATSService) {}

  @Get('supported')
  supported() {
    return this.atsService.getSupported();
  }

  @Post('detect')
  detect(@Body(new ZodValidationPipe(urlBodySchema)) body: { url: string }) {
    return this.atsService.detect(body.url);
  }

  @Post('extract-job')
  extractJob(@Body(new ZodValidationPipe(urlBodySchema)) body: { url: string }) {
    return this.atsService.extractJob(body.url);
  }

  @Post('autofill')
  autofill(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(autofillSchema))
    body: {
      url: string;
      profileId?: string;
      resumeId?: string;
      fields?: FormField[];
      jobId?: string;
    },
  ) {
    return this.atsService.buildAutofillPlan(user.userId, body);
  }

  @Post('validate')
  validate(
    @Body(new ZodValidationPipe(validateSchema))
    body: { fields: Array<{ label: string; required: boolean; value?: string | boolean }> },
  ) {
    return this.atsService.validateFields(body.fields ?? []);
  }

  @Post('submit')
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(submitSchema))
    body: {
      applicationId?: string;
      jobId: string;
      profileId: string;
      resumeId?: string | null;
      platform: ATSPlatform;
      explicitUserApproval: boolean;
      externalApplicationId?: string;
    },
  ) {
    return this.atsService.submit(user.userId, body);
  }
}

@Module({
  imports: [ProfilesModule, JobsModule, AIModule],
  controllers: [ATSController],
  providers: [ATSService],
  exports: [ATSService],
})
export class ATSModule {}
