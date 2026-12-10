import { BadRequestException, Body, Controller, Injectable, Module, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import type { CandidateProfileDto, FormField } from '@applypilot/shared-types';
import { generateAnswerSchema } from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { type DecryptedAiKeys, extractDecryptedAiKeys } from '../common/ai-keys.util';
import { guardAiOutput, sanitizeUntrusted, wrapUntrusted } from '../common/ai-guard';
import { assertPublicHttpUrl, isSafeProviderBaseUrl } from '../common/security';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.module';
import { ProfilesModule, ProfilesService } from '../profiles/profiles.module';
import {
  AIProvider,
  FallbackAIProvider,
  GeminiAIProvider,
  GroqAIProvider,
  MockAIProvider,
  NvidiaAIProvider,
  OpenAICompatibleProvider,
} from './ai-provider';

const profileUrls = (profile: CandidateProfileDto): string[] =>
  [profile.linkedinUrl, profile.githubUrl, profile.portfolioUrl].filter((u): u is string => Boolean(u));

/** Form labels / options come from third-party pages: clean them and cap how many we send to the model. */
function cleanFormFields(fields: FormField[] | undefined): FormField[] {
  return (fields ?? []).slice(0, 150).map((f) => ({
    ...f,
    label: sanitizeUntrusted(f.label, 200).text,
    placeholder: f.placeholder ? sanitizeUntrusted(f.placeholder, 120).text : f.placeholder,
    options: f.options?.slice(0, 200).map((o) => sanitizeUntrusted(o, 200).text),
  }));
}

@Injectable()
export class AIService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profilesService: ProfilesService,
  ) {}

  getProvider(preferred?: string, userKeys?: DecryptedAiKeys): AIProvider {
    const mode = (preferred || process.env.AI_PROVIDER || 'auto').toLowerCase();
    const personalOnly = Boolean(userKeys?.usePersonalKeysOnly);

    const geminiKey = userKeys?.geminiApiKey || (personalOnly ? '' : process.env.GEMINI_API_KEY || '');
    const groqKey = userKeys?.groqApiKey || (personalOnly ? '' : process.env.GROQ_API_KEY || '');
    const nvidiaKey = userKeys?.nvidiaApiKey || (personalOnly ? '' : process.env.NVIDIA_API_KEY || '');
    const openaiKey = userKeys?.openaiApiKey || (personalOnly ? '' : process.env.OPENAI_API_KEY || '');

    const gemini = new GeminiAIProvider(geminiKey, userKeys?.geminiModel || undefined);
    const groq = new GroqAIProvider(groqKey, userKeys?.groqModel || undefined);
    const nvidia = new NvidiaAIProvider(nvidiaKey, userKeys?.nvidiaModel || undefined);
    const openai = new OpenAICompatibleProvider(
      openaiKey,
      (isSafeProviderBaseUrl(userKeys?.openaiBaseUrl) ? userKeys?.openaiBaseUrl : '') ||
        process.env.OPENAI_BASE_URL ||
        'https://api.openai.com/v1',
      'openai',
      userKeys?.openaiModel || undefined,
    );
    const mock = new MockAIProvider();

    if (mode === 'mock') return mock;
    if (mode === 'groq') return new FallbackAIProvider([groq, nvidia, gemini, openai, mock]);
    if (mode === 'nvidia') return new FallbackAIProvider([nvidia, groq, gemini, openai, mock]);
    if (mode === 'openai') return new FallbackAIProvider([openai, groq, nvidia, gemini, mock]);

    // In 'auto' mode, prioritize providers where the user supplied their own custom API key
    const baseOrder: Array<{ p: AIProvider; isCustom: boolean }> = [
      { p: gemini, isCustom: Boolean(userKeys?.geminiApiKey) },
      { p: groq, isCustom: Boolean(userKeys?.groqApiKey) },
      { p: nvidia, isCustom: Boolean(userKeys?.nvidiaApiKey) },
      { p: openai, isCustom: Boolean(userKeys?.openaiApiKey) },
    ];
    const sorted = [
      ...baseOrder.filter((x) => x.isCustom).map((x) => x.p),
      ...baseOrder.filter((x) => !x.isCustom).map((x) => x.p),
      mock,
    ];
    return new FallbackAIProvider(sorted);
  }

  async getProviderForUser(userId: string): Promise<AIProvider> {
    const settings = await this.prisma.userSetting.findUnique({ where: { userId } });
    return this.getProvider(settings?.aiProvider, extractDecryptedAiKeys(settings?.preferences));
  }

  async testConnection(
    userId: string,
    input: {
      provider: 'gemini' | 'groq' | 'nvidia' | 'openai';
      apiKey?: string;
      model?: string;
      baseUrl?: string;
    },
  ) {
    const settings = await this.prisma.userSetting.findUnique({ where: { userId } });
    const saved = extractDecryptedAiKeys(settings?.preferences);
    const requestedBase = input.baseUrl?.trim();
    if (requestedBase) {
      if (!isSafeProviderBaseUrl(requestedBase)) {
        throw new BadRequestException('Custom API base URL must be a public https:// address.');
      }
      await assertPublicHttpUrl(requestedBase);
    }
    let instance: AIProvider;
    if (input.provider === 'gemini') {
      instance = new GeminiAIProvider(input.apiKey?.trim() || saved.geminiApiKey || '', input.model || saved.geminiModel);
    } else if (input.provider === 'groq') {
      instance = new GroqAIProvider(input.apiKey?.trim() || saved.groqApiKey || '', input.model || saved.groqModel);
    } else if (input.provider === 'nvidia') {
      instance = new NvidiaAIProvider(input.apiKey?.trim() || saved.nvidiaApiKey || '', input.model || saved.nvidiaModel);
    } else {
      instance = new OpenAICompatibleProvider(
        input.apiKey?.trim() || saved.openaiApiKey || '',
        requestedBase || (isSafeProviderBaseUrl(saved.openaiBaseUrl) ? saved.openaiBaseUrl : '') || 'https://api.openai.com/v1',
        'openai',
        input.model || saved.openaiModel,
      );
    }

    if (!instance.isConfigured()) {
      return { ok: false, provider: instance.providerName, model: instance.modelName, error: 'No API key provided.' };
    }

    const started = Date.now();
    try {
      const res = await instance.selectBestOption({
        label: 'Health Check',
        desiredValue: 'Yes',
        options: ['Yes', 'No'],
      });
      return {
        ok: true,
        provider: res.provider,
        model: res.model,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        ok: false,
        provider: instance.providerName,
        model: instance.modelName,
        error: err instanceof Error ? err.message : 'Connection failed',
      };
    }
  }

  private async logGeneration(params: {
    userId: string;
    applicationId?: string;
    provider: string;
    model: string;
    taskType: string;
    inputMetadata: Record<string, unknown>;
    output: unknown;
    tokenUsage?: Record<string, unknown>;
  }) {
    await this.prisma.aiGeneration.create({
      data: {
        userId: params.userId,
        applicationId: params.applicationId ?? null,
        provider: params.provider,
        model: params.model,
        taskType: params.taskType,
        inputMetadata: params.inputMetadata as Prisma.InputJsonValue,
        output: params.output as Prisma.InputJsonValue,
        tokenUsage: (params.tokenUsage ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  async generateAnswer(
    userId: string,
    input: {
      profileId: string;
      jobId?: string;
      question: string;
      jobDescription?: string;
      applicationId?: string;
    },
  ) {
    const provider = await this.getProviderForUser(userId);
    const profile = (await this.profilesService.getById(userId, input.profileId)) as unknown as CandidateProfileDto;
    const defaultResume = await this.prisma.resume.findFirst({
      where: { userId, isDefault: true },
      select: { parsedText: true },
    });

    let jobTitle: string | undefined;
    let companyName: string | undefined;
    let jobDescription = input.jobDescription;

    if (input.jobId) {
      const job = await this.prisma.job.findUnique({ where: { id: input.jobId } });
      if (job) {
        jobTitle = job.title;
        companyName = job.companyName;
        jobDescription = job.description;
      }
    }

    const result = await provider.generateAnswer({
      question: sanitizeUntrusted(input.question, 1500).text,
      profile,
      resumeText: defaultResume?.parsedText,
      jobTitle: sanitizeUntrusted(jobTitle, 200).text || undefined,
      companyName: sanitizeUntrusted(companyName, 200).text || undefined,
      jobDescription: wrapUntrusted('job_description', jobDescription, 8000) || undefined,
    });
    result.data = {
      ...result.data,
      suggestedAnswer: result.data.suggestedAnswer
        ? guardAiOutput(result.data.suggestedAnswer, { allowedUrls: profileUrls(profile), maxLen: 4000 }) || null
        : null,
    };

    await this.logGeneration({
      userId,
      applicationId: input.applicationId,
      provider: result.provider,
      model: result.model,
      taskType: 'GENERATE_ANSWER',
      inputMetadata: { profileId: input.profileId, jobId: input.jobId, question: input.question },
      output: result.data,
      tokenUsage: result.tokenUsage,
    });

    return {
      ...result.data,
      provider: result.provider,
      model: result.model,
    };
  }

  async fillForm(
    userId: string,
    input: {
      profileId: string;
      resumeId?: string;
      jobId?: string;
      fields: FormField[];
      screenText?: string;
      jobTitle?: string;
      companyName?: string;
      jobDescription?: string;
    },
  ) {
    const provider = await this.getProviderForUser(userId);
    const profile = (await this.profilesService.getById(userId, input.profileId)) as unknown as CandidateProfileDto;
    const resume = input.resumeId
      ? await this.prisma.resume.findFirst({ where: { id: input.resumeId, userId }, select: { parsedText: true } })
      : await this.prisma.resume.findFirst({ where: { userId, isDefault: true }, select: { parsedText: true } });

    const result = await provider.mapFullForm({
      fields: cleanFormFields(input.fields),
      profile,
      resumeText: resume?.parsedText,
      screenText: wrapUntrusted('page_text', input.screenText, 4500) || undefined,
      jobTitle: sanitizeUntrusted(input.jobTitle, 200).text || undefined,
      companyName: sanitizeUntrusted(input.companyName, 200).text || undefined,
      jobDescription: wrapUntrusted('job_description', input.jobDescription, 8000) || undefined,
    });
    result.data = {
      ...result.data,
      mappedValues: Object.fromEntries(
        Object.entries(result.data.mappedValues ?? {}).map(([k, v]) => [
          k,
          typeof v === 'string' ? guardAiOutput(v, { allowedUrls: profileUrls(profile), maxLen: 3000 }) : v,
        ]),
      ) as Record<string, string>,
    };

    await this.logGeneration({
      userId,
      provider: result.provider,
      model: result.model,
      taskType: 'MAP_FULL_FORM',
      inputMetadata: { profileId: input.profileId, fieldCount: input.fields.length },
      output: result.data,
      tokenUsage: result.tokenUsage,
    });

    return {
      ...result.data,
      provider: result.provider,
      model: result.model,
    };
  }

  async selectOption(
    userId: string,
    input: {
      profileId?: string;
      label: string;
      desiredValue: string;
      options: string[];
    },
  ) {
    const provider = await this.getProviderForUser(userId);
    const profile = input.profileId
      ? ((await this.profilesService.getById(userId, input.profileId)) as unknown as CandidateProfileDto)
      : undefined;
    const defaultResume = await this.prisma.resume.findFirst({
      where: { userId, isDefault: true },
      select: { parsedText: true },
    });

    const result = await provider.selectBestOption({
      label: sanitizeUntrusted(input.label, 200).text,
      desiredValue: sanitizeUntrusted(input.desiredValue, 200).text,
      options: (input.options ?? []).slice(0, 200).map((o) => sanitizeUntrusted(o, 200).text),
      profile,
      resumeText: defaultResume?.parsedText,
    });

    return {
      ...result.data,
      provider: result.provider,
      model: result.model,
    };
  }

  async analyzeJob(userId: string, description: string) {
    const provider = await this.getProviderForUser(userId);
    const res = await provider.analyzeJob(wrapUntrusted('job_description', description, 12000));
    await this.logGeneration({
      userId,
      provider: res.provider,
      model: res.model,
      taskType: 'ANALYZE_JOB',
      inputMetadata: { length: description.length },
      output: res.data,
    });
    return res.data;
  }

  async parseResume(userId: string, text: string) {
    const provider = await this.getProviderForUser(userId);
    const res = await provider.parseResumeText(sanitizeUntrusted(text, 30000).text);
    await this.logGeneration({
      userId,
      provider: res.provider,
      model: res.model,
      taskType: 'PARSE_RESUME',
      inputMetadata: { length: text.length },
      output: res.data,
    });
    return res.data;
  }
}

const uuid = z.string().uuid();
const fieldSchema = z
  .object({
    id: z.string().max(300),
    name: z.string().max(300).optional(),
    label: z.string().max(400),
    type: z.string().max(40),
    required: z.boolean().optional(),
    placeholder: z.string().max(300).optional(),
    options: z.array(z.string().max(300)).max(300).optional(),
    semanticKey: z.string().max(80).optional(),
    selectorHint: z.string().max(500).optional(),
  })
  .passthrough();
const fillFormSchema = z.object({
  profileId: uuid,
  resumeId: uuid.optional(),
  jobId: uuid.optional(),
  fields: z.array(fieldSchema).max(200),
  screenText: z.string().max(20000).optional(),
  jobTitle: z.string().max(300).optional(),
  companyName: z.string().max(300).optional(),
  jobDescription: z.string().max(30000).optional(),
});
const selectOptionSchema = z.object({
  profileId: uuid.optional(),
  label: z.string().max(400),
  desiredValue: z.string().max(400).default(''),
  options: z.array(z.string().max(300)).max(300),
});
const textSchema = (key: string, max: number) => z.object({ [key]: z.string().max(max).default('') });
const matchJobSchema = z.object({
  jobTitle: z.string().max(300),
  companyName: z.string().max(300),
  matchScore: z.number().min(0).max(100),
  matchedSkills: z.array(z.string().max(80)).max(60),
  missingSkills: z.array(z.string().max(80)).max(60),
});
const testKeySchema = z.object({
  provider: z.enum(['gemini', 'groq', 'nvidia', 'openai']),
  apiKey: z.string().max(400).optional(),
  model: z.string().max(120).optional(),
  baseUrl: z.string().max(300).optional(),
});

@ApiTags('AI')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
// Every AI call costs money and is a prompt-injection surface: cap how fast one client can use them.
@Throttle({ default: { limit: 40, ttl: 60_000 } })
@Controller('ai')
export class AIController {
  constructor(private readonly aiService: AIService) {}

  @Post('generate-answer')
  generateAnswer(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(generateAnswerSchema))
    body: {
      profileId: string;
      jobId?: string;
      question: string;
      jobDescription?: string;
      applicationId?: string;
    },
  ) {
    return this.aiService.generateAnswer(user.userId, body);
  }

  @Post('fill-form')
  fillForm(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(fillFormSchema))
    body: {
      profileId: string;
      resumeId?: string;
      jobId?: string;
      fields: FormField[];
      screenText?: string;
      jobTitle?: string;
      companyName?: string;
      jobDescription?: string;
    },
  ) {
    return this.aiService.fillForm(user.userId, body);
  }

  @Post('select-option')
  selectOption(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(selectOptionSchema))
    body: {
      profileId?: string;
      label: string;
      desiredValue: string;
      options: string[];
    },
  ) {
    return this.aiService.selectOption(user.userId, body);
  }

  @Post('analyze-job')
  analyzeJob(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(textSchema('description', 30000))) body: { description: string },
  ) {
    return this.aiService.analyzeJob(user.userId, body.description || '');
  }

  @Post('parse-resume')
  parseResume(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(textSchema('text', 60000))) body: { text: string },
  ) {
    return this.aiService.parseResume(user.userId, body.text || '');
  }

  @Post('match-job')
  async matchJobSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(matchJobSchema))
    body: {
      jobTitle: string;
      companyName: string;
      matchScore: number;
      matchedSkills: string[];
      missingSkills: string[];
    },
  ) {
    const provider = await this.aiService.getProviderForUser(user.userId);
    const r = await provider.summarizeMatch(body);
    return r.data;
  }

  @Post('test-key')
  testKey(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(testKeySchema))
    body: {
      provider: 'gemini' | 'groq' | 'nvidia' | 'openai';
      apiKey?: string;
      model?: string;
      baseUrl?: string;
    },
  ) {
    return this.aiService.testConnection(user.userId, body);
  }
}

@Module({
  imports: [ProfilesModule],
  controllers: [AIController],
  providers: [AIService],
  exports: [AIService],
})
export class AIModule {}
