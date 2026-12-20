import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { FREE_AUTOFILL_LIMIT, hasUnlimitedAutofillPlan } from '@applypilot/config';
import type { AutofillQuotaDto, CandidateProfileDto, FormField, PlanCode } from '@applypilot/shared-types';
import { generateAnswerSchema } from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { type DecryptedAiKeys, extractDecryptedAiKeys, summarizeAiKeys } from '../common/ai-keys.util';
import { guardAiOutput, sanitizeUntrusted, wrapUntrusted } from '../common/ai-guard';
import { assertPublicHttpUrl, isSafeProviderBaseUrl } from '../common/security';
import { canUserAccessJob } from '../common/job-access';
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
import { type CaptchaSolveInput, type CaptchaSolveResult, solveCaptchaWithGemini } from './captcha-solver';
import { type AnswerContext, answerQuestion, classifyQuestion, isLongType } from './quality/answer-engine';
import { findSimilar, normalizeQuestion } from './quality/answer-bank';
import { buildFactBank } from './quality/fact-bank';
import { mapFormFields } from './quality/form-fill';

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

  async getAutofillQuota(userId: string, jobId?: string | null): Promise<AutofillQuotaDto> {
    const now = new Date();
    const [activeSub, settings, sessions] = await Promise.all([
      this.prisma.subscription.findFirst({
        where: { userId, status: 'ACTIVE', endsAt: { gt: now } },
        orderBy: { endsAt: 'desc' },
        select: { planCode: true },
      }),
      this.prisma.userSetting.findUnique({ where: { userId }, select: { preferences: true } }),
      this.prisma.automationSession.findMany({
        where: { userId, sessionStatus: { in: ['FILLED', 'SUBMITTED'] } },
        select: { jobId: true },
      }),
    ]);

    const planCode = (activeSub?.planCode ?? 'FREE') as PlanCode;
    const keySummary = summarizeAiKeys(settings?.preferences);
    const hasCustomKey = keySummary.hasAnyCustomKey;
    const isProOrMax = hasUnlimitedAutofillPlan(planCode);
    const isUnlimited = isProOrMax || hasCustomKey;
    const unlimitedReason = isProOrMax ? 'PRO_OR_MAX' : hasCustomKey ? 'BYOK_KEY' : null;

    const distinctJobIds = new Set(sessions.map((s) => s.jobId));
    const usedCount = distinctJobIds.size;
    const cleanJobId = jobId?.trim() || null;
    const alreadyFilledJob = Boolean(cleanJobId && distinctJobIds.has(cleanJobId));
    const limit = isUnlimited ? null : FREE_AUTOFILL_LIMIT;
    const remaining = isUnlimited ? null : Math.max(0, FREE_AUTOFILL_LIMIT - usedCount);
    const upgradeRequired = !isUnlimited && !alreadyFilledJob && usedCount >= FREE_AUTOFILL_LIMIT;

    return {
      planCode,
      isUnlimited,
      hasCustomKey,
      unlimitedReason,
      usedCount,
      limit,
      remaining,
      upgradeRequired,
      alreadyFilledJob,
    };
  }

  async authorizeAutofill(userId: string, jobId?: string | null): Promise<AutofillQuotaDto> {
    const quota = await this.getAutofillQuota(userId, jobId);
    if (quota.upgradeRequired) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'AUTOFILL_FREE_LIMIT_REACHED',
        message: `You have used all ${FREE_AUTOFILL_LIMIT} free application autofills. Upgrade to Pro or Max, or connect your own AI API key in Settings to unlock unlimited autofills.`,
        quota,
      });
    }
    return quota;
  }

  async recordAutofillUsage(
    userId: string,
    input: { jobId: string; platform?: string; filledCount: number },
  ): Promise<AutofillQuotaDto> {
    if (input.filledCount > 0) {
      const job = await this.prisma.job.findUnique({
        where: { id: input.jobId },
        select: { id: true, approvalStatus: true, recruiterUserId: true, metadata: true },
      });
      if (job && canUserAccessJob(job, userId)) {
        const existing = await this.prisma.automationSession.findFirst({
          where: {
            userId,
            jobId: input.jobId,
            sessionStatus: { in: ['FILLED', 'SUBMITTED'] },
          },
          select: { id: true },
        });
        if (!existing) {
          await this.prisma.automationSession.create({
            data: {
              userId,
              jobId: input.jobId,
              platform: (input.platform || 'UNKNOWN').slice(0, 60),
              sessionStatus: 'FILLED',
              executionLog: { filledCount: Math.min(input.filledCount, 500), source: 'extension' } as Prisma.InputJsonValue,
            },
          });
        }
      }
    }
    return this.getAutofillQuota(userId, input.jobId);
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
      const resolvedBase =
        requestedBase || (isSafeProviderBaseUrl(saved.openaiBaseUrl) ? saved.openaiBaseUrl : '') || 'https://api.openai.com/v1';
      if (!isSafeProviderBaseUrl(resolvedBase)) {
        throw new BadRequestException('Custom API base URL must be a public https:// address.');
      }
      await assertPublicHttpUrl(resolvedBase);
      instance = new OpenAICompatibleProvider(
        input.apiKey?.trim() || saved.openaiApiKey || '',
        resolvedBase,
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

  /** The profile a resume belongs to (or the user's default one), with experiences, projects, certifications... */
  async getProfileForUser(userId: string, profileId?: string | null): Promise<CandidateProfileDto | null> {
    try {
      if (profileId) return (await this.profilesService.getById(userId, profileId)) as unknown as CandidateProfileDto;
      const all = (await this.profilesService.list(userId)) as unknown as CandidateProfileDto[];
      const first = all.find((p) => p.isDefault) ?? all[0];
      return first ? ((await this.profilesService.getById(userId, first.id)) as unknown as CandidateProfileDto) : null;
    } catch {
      return null;
    }
  }

  /** Everything the writing engines need for one user + profile (+ resume), built once per request. */
  async loadWritingContext(
    userId: string,
    profileId: string,
    opts: { resumeId?: string; job?: { title?: string; company?: string; description?: string } } = {},
  ): Promise<AnswerContext & { resumeText: string | null }> {
    const provider = await this.getProviderForUser(userId);
    const profile = (await this.profilesService.getById(userId, profileId)) as unknown as CandidateProfileDto;
    const resume = opts.resumeId
      ? await this.prisma.resume.findFirst({ where: { id: opts.resumeId, userId }, select: { parsedText: true, parsedData: true } })
      : await this.prisma.resume.findFirst({ where: { userId, isDefault: true }, select: { parsedText: true, parsedData: true } });
    const bank = buildFactBank({
      profile,
      resumeData: (resume?.parsedData ?? null) as never,
      resumeText: resume?.parsedText,
    });
    return { provider, profile, bank, job: opts.job, resumeText: resume?.parsedText ?? null };
  }

  private async similarApproved(userId: string, question: string, type: string, company?: string) {
    const entries = await this.prisma.answerBankEntry.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: { id: true, question: true, normalizedQuestion: true, questionType: true, answer: true, useCount: true },
    });
    return findSimilar(entries, question, type, { company });
  }

  async generateAnswer(
    userId: string,
    input: {
      profileId: string;
      jobId?: string;
      question: string;
      questionType?: string;
      jobDescription?: string;
      applicationId?: string;
      options?: string[];
      maxLength?: number;
    },
  ) {
    let jobTitle: string | undefined;
    let companyName: string | undefined;
    let jobDescription = input.jobDescription;
    if (input.jobId) {
      const job = await this.prisma.job.findUnique({ where: { id: input.jobId } });
      if (job && canUserAccessJob(job, userId)) {
        jobTitle = job.title;
        companyName = job.companyName;
        jobDescription = job.description;
      }
    }
    const ctx = await this.loadWritingContext(userId, input.profileId, {
      job: { title: jobTitle, company: companyName, description: jobDescription },
    });
    const profile = ctx.profile;
    const question = sanitizeUntrusted(input.question, 1500).text;
    const q = { label: question, fieldType: input.questionType, options: input.options, maxLength: input.maxLength };
    const kind = classifyQuestion(q);

    // Long-form questions: the v2 engine (type-aware, grounded, human). Reuse approved answers as a starting point.
    if (isLongType(kind)) {
      const similar = await this.similarApproved(userId, question, kind, companyName);
      const recent = await this.prisma.answerBankEntry.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: 5, select: { answer: true } });
      const highStakes = kind === 'motivation' || kind === 'behavioral' || kind === 'cover_letter';
      const useJudge = highStakes ? process.env.AI_JUDGE_ANSWERS !== '0' : process.env.AI_JUDGE_ANSWERS === '1';
      const res = await answerQuestion(q, {
        ...ctx,
        similarApproved: similar.map((e) => ({ question: e.question, answer: e.answer })),
        recentAnswers: recent.map((r) => r.answer),
        useJudge,
      });
      const data = {
        question: input.question,
        suggestedAnswer: res.answer ? guardAiOutput(res.answer, { allowedUrls: profileUrls(profile), maxLen: 4000 }) || null : null,
        confidence: res.confidence,
        missingInformation: res.missingInformation,
        groundedFacts: res.groundedFactIds,
        requiresUserInput: res.requiresUserInput || !res.answer,
        questionKind: kind,
        source: res.source,
        outline: res.outline,
      };
      await this.logGeneration({
        userId,
        applicationId: input.applicationId,
        provider: ctx.provider.providerName,
        model: ctx.provider.modelName,
        taskType: 'GENERATE_ANSWER_V2',
        inputMetadata: { profileId: input.profileId, jobId: input.jobId, question: input.question, kind, quality: res.quality ?? null },
        output: data,
      });
      return { ...data, provider: ctx.provider.providerName, model: ctx.provider.modelName };
    }

    // Short / structured / identity questions: structured profile data first, then the original rule+LLM path
    // with a profile that no longer carries salary, notice period or preferences it does not need.
    const structured = await answerQuestion(q, ctx);
    if (structured.answer) {
      return {
        question: input.question,
        suggestedAnswer: structured.answer,
        confidence: structured.confidence,
        missingInformation: [],
        groundedFacts: [],
        requiresUserInput: false,
        questionKind: kind,
        source: structured.source,
        provider: ctx.provider.providerName,
        model: ctx.provider.modelName,
      };
    }
    if (structured.requiresUserInput && kind !== 'identity') {
      return {
        question: input.question,
        suggestedAnswer: null,
        confidence: 'LOW' as const,
        missingInformation: structured.missingInformation,
        groundedFacts: [],
        requiresUserInput: true,
        questionKind: kind,
        source: structured.source,
        provider: ctx.provider.providerName,
        model: ctx.provider.modelName,
      };
    }

    const label = `${kind}`;
    const needsComp = /salary|ctc|compensation|notice/i.test(question);
    const slim = needsComp ? profile : ({ ...profile, expectedSalary: null, noticePeriod: null, preferences: null } as CandidateProfileDto);
    const result = await ctx.provider.generateAnswer({
      question,
      profile: slim,
      resumeText: ctx.resumeText,
      jobTitle: sanitizeUntrusted(jobTitle, 200).text || undefined,
      companyName: sanitizeUntrusted(companyName, 200).text || undefined,
      jobDescription: jobDescription ? sanitizeUntrusted(jobDescription, 1500).text : undefined,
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
      inputMetadata: { profileId: input.profileId, jobId: input.jobId, question: input.question, kind: label },
      output: result.data,
      tokenUsage: result.tokenUsage,
    });

    return {
      ...result.data,
      questionKind: kind,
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
    await this.authorizeAutofill(userId, input.jobId);

    let jobTitle = sanitizeUntrusted(input.jobTitle, 200).text || undefined;
    let companyName = sanitizeUntrusted(input.companyName, 200).text || undefined;
    let jobDescription = input.jobDescription ? sanitizeUntrusted(input.jobDescription, 8000).text : undefined;
    if (input.jobId) {
      const job = await this.prisma.job.findUnique({
        where: { id: input.jobId },
        select: { title: true, companyName: true, description: true, approvalStatus: true, recruiterUserId: true, metadata: true },
      });
      if (job && canUserAccessJob(job, userId)) {
        jobTitle = job.title;
        companyName = job.companyName;
        jobDescription = job.description ?? jobDescription;
      }
    }
    const ctx = await this.loadWritingContext(userId, input.profileId, {
      resumeId: input.resumeId,
      job: { title: jobTitle, company: companyName, description: jobDescription },
    });
    const profile = ctx.profile;
    const fields = cleanFormFields(input.fields);

    // v2: classify -> structured answers -> compact fact-based mapping -> long-form engine.
    const v2 = await mapFormFields(fields, { ...ctx, screenText: input.screenText, useJudge: false });

    // Anything v2 did not answer (identity/contact/dropdowns that need the original rules) goes to the original
    // mapper, but with salary / notice / preferences removed unless a remaining field actually asks for them.
    const remaining = fields.filter((f) => !(f.id in v2.mappedValues) && classifyQuestion({ label: f.label, fieldType: f.type, options: f.options }) !== 'file');
    let legacy: { mappedValues: Record<string, string>; missingFields: string[] } = { mappedValues: {}, missingFields: [] };
    let provider = ctx.provider.providerName;
    let model = ctx.provider.modelName;
    let tokenUsage: Record<string, unknown> | undefined;
    if (remaining.length) {
      const needsComp = remaining.some((f) => /salary|ctc|compensation|notice/i.test(f.label));
      const slim = needsComp ? profile : ({ ...profile, expectedSalary: null, noticePeriod: null, preferences: null } as CandidateProfileDto);
      const res = await ctx.provider.mapFullForm({
        fields: remaining,
        profile: slim,
        resumeText: ctx.resumeText,
        screenText: wrapUntrusted('page_text', input.screenText, 4500) || undefined,
        jobTitle,
        companyName,
        jobDescription: jobDescription ? wrapUntrusted('job_description', jobDescription, 3000) : undefined,
      });
      legacy = { mappedValues: res.data.mappedValues ?? {}, missingFields: res.data.missingFields ?? [] };
      provider = res.provider;
      model = res.model;
      tokenUsage = res.tokenUsage;
    }

    const safe = (v: unknown) => (typeof v === 'string' ? guardAiOutput(v, { allowedUrls: profileUrls(profile), maxLen: 3000 }) : v);
    const merged: Record<string, string> = {};
    for (const [k, v] of Object.entries(legacy.mappedValues)) {
      // Never let the old mapper put a value that is not one of the field's options into a select/radio.
      const f = fields.find((x) => x.id === k);
      const ok = f?.options?.length ? f.options.find((o) => o === v) : v;
      if (ok) merged[k] = safe(ok) as string;
    }
    for (const [k, v] of Object.entries(v2.mappedValues)) merged[k] = safe(v) as string;

    const missing = [...new Set([...v2.missingFields, ...legacy.missingFields])].filter(
      (label) => !fields.some((f) => f.label === label && f.id in merged),
    );

    const data = { mappedValues: merged, missingFields: missing, needsReview: v2.needsReview, fieldDetails: v2.details };
    await this.logGeneration({
      userId,
      provider,
      model,
      taskType: 'MAP_FULL_FORM',
      inputMetadata: { profileId: input.profileId, fieldCount: input.fields.length, v2Answered: Object.keys(v2.mappedValues).length },
      output: data,
      tokenUsage,
    });

    return { ...data, provider, model };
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

  async solveCaptcha(userId: string, input: CaptchaSolveInput): Promise<CaptchaSolveResult> {
    const settings = await this.prisma.userSetting.findUnique({ where: { userId } });
    const keys = extractDecryptedAiKeys(settings?.preferences);
    // Require the user's own Gemini API key so this vision endpoint cannot drain shared server quota.
    const apiKey = keys.geminiApiKey;
    if (!apiKey) {
      throw new BadRequestException('Add your own Gemini API key in Settings to enable CAPTCHA auto-solve.');
    }
    const model = keys.geminiModel || process.env.GEMINI_MODEL || process.env.AI_MODEL || 'gemini-2.5-flash';
    return solveCaptchaWithGemini(apiKey, model, input);
  }

  // ---- Answer Bank (approved answers the user can reuse) ------------------------------------------------------
  listAnswerBank(userId: string) {
    return this.prisma.answerBankEntry.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: 200 });
  }

  async saveToAnswerBank(
    userId: string,
    input: { question: string; answer: string; questionType?: string; companyName?: string; jobTitle?: string },
  ) {
    const question = sanitizeUntrusted(input.question, 1500).text;
    const type = input.questionType || classifyQuestion({ label: question, fieldType: 'textarea' });
    const normalizedQuestion = normalizeQuestion(question, input.companyName);
    const existing = await this.prisma.answerBankEntry.findFirst({ where: { userId, normalizedQuestion, companyName: input.companyName ?? null } });
    if (existing) {
      return this.prisma.answerBankEntry.update({ where: { id: existing.id }, data: { answer: input.answer, questionType: type, jobTitle: input.jobTitle ?? existing.jobTitle } });
    }
    return this.prisma.answerBankEntry.create({
      data: { userId, question, normalizedQuestion, questionType: type, answer: input.answer, companyName: input.companyName ?? null, jobTitle: input.jobTitle ?? null },
    });
  }

  async deleteFromAnswerBank(userId: string, id: string) {
    await this.prisma.answerBankEntry.deleteMany({ where: { id, userId } });
    return { ok: true };
  }

  /** Records accept / edit / reject so quality can be measured on real usage. */
  async recordFeedback(
    userId: string,
    input: { kind: string; action: 'accepted' | 'edited' | 'rejected'; refId?: string; original?: string; final?: string },
  ) {
    let editRatio: number | null = null;
    if (input.original != null && input.final != null) {
      const a = input.original;
      const b = input.final;
      const max = Math.max(a.length, b.length) || 1;
      // Cheap proxy for edit distance: share of characters outside the common prefix and suffix.
      let p = 0;
      while (p < a.length && p < b.length && a[p] === b[p]) p++;
      let sfx = 0;
      while (sfx < a.length - p && sfx < b.length - p && a[a.length - 1 - sfx] === b[b.length - 1 - sfx]) sfx++;
      editRatio = Math.min(1, (Math.max(a.length, b.length) - p - sfx) / max);
    }
    await this.prisma.aiFeedback.create({ data: { userId, kind: input.kind, action: input.action, refId: input.refId ?? null, editRatio } });
    return { ok: true, editRatio };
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
    value: z.string().max(1000).optional(),
  })
  .strict();
const autofillRecordSchema = z.object({
  jobId: z.string().uuid(),
  platform: z.string().max(60).optional(),
  filledCount: z.number().int().min(0).max(500),
});
const autofillAuthorizeSchema = z.object({
  jobId: z.string().uuid().optional().nullable(),
});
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
// ~1MB of base64 is plenty for a captcha crop; anything bigger is not a captcha.
export const solveCaptchaSchema = z.object({
  imageBase64: z
    .string()
    .max(1_400_000)
    .regex(/^[A-Za-z0-9+/=]+$/, 'imageBase64 must be raw base64 without a data: prefix'),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']).default('image/png'),
  kind: z.enum(['text', 'image-select']).default('text'),
  prompt: z.string().max(300).optional(),
  grid: z
    .object({ cols: z.number().int().min(1).max(6), rows: z.number().int().min(1).max(6) })
    .optional(),
});
const answerBankSchema = z.object({
  question: z.string().min(2).max(2000),
  answer: z.string().min(1).max(6000),
  questionType: z.string().max(40).optional(),
  companyName: z.string().max(200).optional(),
  jobTitle: z.string().max(200).optional(),
});
const feedbackSchema = z.object({
  kind: z.enum(['answer', 'email', 'cover_letter', 'resume', 'form_fill']),
  action: z.enum(['accepted', 'edited', 'rejected']),
  refId: z.string().max(80).optional(),
  original: z.string().max(12000).optional(),
  final: z.string().max(12000).optional(),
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

  @Get('autofill-quota')
  autofillQuota(
    @CurrentUser() user: AuthenticatedUser,
    @Query('jobId') jobId?: string,
  ) {
    const safeJobId = jobId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId) ? jobId : undefined;
    return this.aiService.getAutofillQuota(user.userId, safeJobId);
  }

  @Post('autofill/authorize')
  autofillAuthorize(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(autofillAuthorizeSchema)) body: { jobId?: string | null },
  ) {
    return this.aiService.authorizeAutofill(user.userId, body.jobId ?? undefined);
  }

  @Post('autofill/record')
  autofillRecord(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(autofillRecordSchema))
    body: { jobId: string; platform?: string; filledCount: number },
  ) {
    return this.aiService.recordAutofillUsage(user.userId, body);
  }

  @Post('generate-answer')
  generateAnswer(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(generateAnswerSchema))
    body: {
      profileId: string;
      jobId?: string;
      question: string;
      questionType?: string;
      jobDescription?: string;
      applicationId?: string;
      options?: string[];
      maxLength?: number;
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

  @Post('solve-captcha')
  // Vision calls are costly and a captcha needs few attempts per application: keep this tighter than the class default.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  solveCaptcha(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(solveCaptchaSchema)) body: CaptchaSolveInput,
  ) {
    return this.aiService.solveCaptcha(user.userId, body);
  }

  @Get('answer-bank')
  listAnswerBank(@CurrentUser() user: AuthenticatedUser) {
    return this.aiService.listAnswerBank(user.userId);
  }

  @Post('answer-bank')
  saveAnswerBank(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(answerBankSchema))
    body: { question: string; answer: string; questionType?: string; companyName?: string; jobTitle?: string },
  ) {
    return this.aiService.saveToAnswerBank(user.userId, body);
  }

  @Delete('answer-bank/:id')
  deleteAnswerBank(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.aiService.deleteFromAnswerBank(user.userId, id);
  }

  @Post('feedback')
  feedback(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(feedbackSchema))
    body: { kind: string; action: 'accepted' | 'edited' | 'rejected'; refId?: string; original?: string; final?: string },
  ) {
    return this.aiService.recordFeedback(user.userId, body);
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
