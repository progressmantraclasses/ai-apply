import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { limitAdvice } from '@applypilot/config';
import type { AutofillQuotaDto, CandidateProfileDto, FormField } from '@applypilot/shared-types';
import { generateAnswerSchema } from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { type DecryptedAiKeys, extractDecryptedAiKeys, summarizeAiKeys } from '../common/ai-keys.util';
import { loadUserPlan, startOfUtcDay } from '../common/plan-limits';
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
import { type AnswerContext, answerQuestion, classifyQuestion, isLongType, resolveField, validateOption } from './quality/answer-engine';
import { findSimilar, normalizeQuestion } from './quality/answer-bank';
import { buildFactBank } from './quality/fact-bank';
import { type FormFillContext, mapFormFields } from './quality/form-fill';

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
    return new FallbackAIProvider(sorted, !baseOrder.some((x) => x.isCustom));
  }

  async getAutofillQuota(userId: string, jobId?: string | null): Promise<AutofillQuotaDto> {
    const [{ planCode, hasOwnKey, limits }, sessions] = await Promise.all([
      loadUserPlan(this.prisma, userId),
      this.prisma.automationSession.findMany({
        where: { userId, sessionStatus: { in: ['FILLED', 'SUBMITTED'] } },
        select: { jobId: true, startedAt: true },
      }),
    ]);

    const limit = limits.autofills;
    const isUnlimited = limit === null;
    const hasCustomKey = hasOwnKey;
    const unlimitedReason = isUnlimited ? 'BYOK_KEY' : null;

    const dayStart = startOfUtcDay();
    const everFilled = new Set(sessions.map((s) => s.jobId));
    const counted = limits.autofillPeriod === 'day' ? new Set(sessions.filter((s) => s.startedAt >= dayStart).map((s) => s.jobId)) : everFilled;
    const usedCount = counted.size;
    const cleanJobId = jobId?.trim() || null;
    const alreadyFilledJob = Boolean(cleanJobId && everFilled.has(cleanJobId));
    const remaining = limit === null ? null : Math.max(0, limit - usedCount);
    const upgradeRequired = limit !== null && !alreadyFilledJob && usedCount >= limit;

    return {
      planCode,
      isUnlimited,
      hasCustomKey,
      unlimitedReason,
      period: limits.autofillPeriod,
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
        message: `You have used all ${quota.limit} autofills${quota.period === 'day' ? ' for today' : ''}. ${limitAdvice(quota.planCode, quota.hasCustomKey)}`,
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

  async logGeneration(params: {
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
    opts: { resumeId?: string; jobId?: string; job?: { title?: string; company?: string; description?: string } } = {},
  ): Promise<AnswerContext & { resumeText: string | null }> {
    const select = { parsedText: true, parsedData: true } as const;
    const pickResume = async () => {
      if (opts.resumeId) return this.prisma.resume.findFirst({ where: { id: opts.resumeId, userId }, select });
      // No resume named: the one tailored for this job says most about it, then the default one.
      const [tailored, standard] = await Promise.all([
        opts.jobId ? this.prisma.resume.findFirst({ where: { userId, jobId: opts.jobId, kind: 'TAILORED' }, orderBy: { createdAt: 'desc' }, select }) : null,
        this.prisma.resume.findFirst({ where: { userId, isDefault: true }, select }),
      ]);
      return tailored ?? standard;
    };
    const [provider, profile, resume] = await Promise.all([
      this.getProviderForUser(userId),
      this.profilesService.getById(userId, profileId) as unknown as Promise<CandidateProfileDto>,
      pickResume(),
    ]);
    const bank = buildFactBank({
      profile,
      resumeData: (resume?.parsedData ?? null) as never,
      resumeText: resume?.parsedText,
    });
    return { provider, profile, bank, job: opts.job, resumeText: resume?.parsedText ?? null };
  }

  /** The user's approved answers, newest first; loaded once per request and matched in memory. */
  private approvedAnswers(userId: string) {
    return this.prisma.answerBankEntry.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: { id: true, question: true, normalizedQuestion: true, questionType: true, answer: true, useCount: true, companyName: true },
    });
  }

  /** Title, company and description of a job the user may see; the caller's own values otherwise. */
  private async jobContext(userId: string, jobId: string | undefined, given: { title?: string; company?: string; description?: string }) {
    if (!jobId) return given;
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      select: { title: true, companyName: true, description: true, approvalStatus: true, recruiterUserId: true, metadata: true },
    });
    if (!job || !canUserAccessJob(job, userId)) return given;
    return { title: job.title, company: job.companyName, description: job.description ?? given.description };
  }

  async generateAnswer(
    userId: string,
    input: {
      profileId: string;
      jobId?: string;
      resumeId?: string;
      question: string;
      questionType?: string;
      jobDescription?: string;
      applicationId?: string;
      options?: string[];
      maxLength?: number;
    },
  ) {
    const [job, base, approved] = await Promise.all([
      this.jobContext(userId, input.jobId, { description: input.jobDescription }),
      this.loadWritingContext(userId, input.profileId, { resumeId: input.resumeId, jobId: input.jobId }),
      this.approvedAnswers(userId),
    ]);
    const ctx = { ...base, job };
    const profile = ctx.profile;
    const question = sanitizeUntrusted(input.question, 1500).text;
    const q = { label: question, fieldType: input.questionType, options: input.options, maxLength: input.maxLength };
    const kind = classifyQuestion(q);

    // Long-form questions: the v2 engine (type-aware, grounded, human). Reuse approved answers as a starting point.
    if (isLongType(kind)) {
      const similar = findSimilar(approved, question, kind, { company: job.company });
      // The judge is a second model call, so it runs only when asked for; the free checks run every time.
      const useJudge = process.env.AI_JUDGE_ANSWERS === '1';
      const res = await answerQuestion(q, {
        ...ctx,
        similarApproved: similar,
        recentAnswers: approved.slice(0, 5).map((r) => r.answer),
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

    // Short questions: saved data first, then one compact fact-based call. Same path as form filling.
    const field = { id: 'q', name: '', label: question, type: (input.questionType || 'text') as FormField['type'], required: true, options: input.options, maxLength: input.maxLength };
    const res = await mapFormFields([field], ctx);
    const detail = res.details.q;
    const data = {
      question: input.question,
      suggestedAnswer: res.mappedValues.q ? guardAiOutput(res.mappedValues.q, { allowedUrls: profileUrls(profile), maxLen: 4000 }) || null : null,
      confidence: detail?.confidence ?? ('LOW' as const),
      missingInformation: res.unanswered.map((u) => u.reason),
      groundedFacts: [] as string[],
      requiresUserInput: !res.mappedValues.q,
      questionKind: kind,
      source: detail?.source ?? ('skipped' as const),
    };
    if (res.usedLlm) {
      await this.logGeneration({
        userId,
        applicationId: input.applicationId,
        provider: ctx.provider.providerName,
        model: ctx.provider.modelName,
        taskType: 'GENERATE_ANSWER',
        inputMetadata: { profileId: input.profileId, jobId: input.jobId, question: input.question, kind },
        output: data,
      });
    }
    return { ...data, provider: ctx.provider.providerName, model: ctx.provider.modelName };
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
      /** Answer from saved data only and return at once; `pendingFieldIds` lists what a second, normal call should send. */
      fastOnly?: boolean;
    },
  ) {

    const given = {
      title: sanitizeUntrusted(input.jobTitle, 200).text || undefined,
      company: sanitizeUntrusted(input.companyName, 200).text || undefined,
      description: input.jobDescription ? sanitizeUntrusted(input.jobDescription, 12000).text : undefined,
    };
    // Independent reads: together they cost one database round trip instead of six.
    const [, job, base, approved] = await Promise.all([
      this.authorizeAutofill(userId, input.jobId),
      input.fastOnly ? given : this.jobContext(userId, input.jobId, given),
      this.loadWritingContext(userId, input.profileId, { resumeId: input.resumeId, jobId: input.jobId }),
      input.fastOnly ? [] : this.approvedAnswers(userId),
    ]);
    const fields = cleanFormFields(input.fields);
    const ctx: FormFillContext = {
      ...base,
      job,
      screenText: input.screenText,
      useJudge: false,
      recentAnswers: approved.slice(0, 5).map((a) => a.answer),
      findApproved: (question, type) => findSimilar(approved, question, type, { company: job.company }),
    };
    const filled = await mapFormFields(fields, ctx, { fastOnly: input.fastOnly });

    const { providerName: provider, modelName: model } = ctx.provider;
    const originals = new Map(input.fields.map((f) => [f.id, f]));
    const cleaned = new Map(fields.map((f) => [f.id, f]));
    const mappedValues: Record<string, string> = {};
    for (const [id, value] of Object.entries(filled.mappedValues)) {
      // Give an option back exactly as the page wrote it, not the cleaned copy the model saw.
      const at = cleaned.get(id)?.options?.indexOf(value) ?? -1;
      const isAi = filled.details[id]?.source !== 'structured';
      const safe = at >= 0 ? originals.get(id)?.options?.[at] : isAi ? guardAiOutput(value, { allowedUrls: profileUrls(ctx.profile), maxLen: 3000 }) : value;
      if (safe) mappedValues[id] = safe;
    }
    const data = {
      mappedValues,
      missingFields: filled.missingFields,
      needsReview: filled.needsReview,
      fieldDetails: filled.details,
      unanswered: filled.unanswered,
      pendingFieldIds: filled.pendingFieldIds,
    };
    if (!input.fastOnly) {
      await this.logGeneration({
        userId,
        provider,
        model,
        taskType: 'MAP_FULL_FORM',
        inputMetadata: { profileId: input.profileId, fieldCount: input.fields.length, usedLlm: filled.usedLlm, answered: Object.keys(mappedValues).length },
        output: data,
      });
    }
    return { ...data, provider, model };
  }

  async selectOption(
    userId: string,
    input: {
      profileId?: string;
      resumeId?: string;
      jobId?: string;
      label: string;
      desiredValue: string;
      options: string[];
    },
  ) {
    const options = (input.options ?? []).slice(0, 250);
    const clean = options.map((o) => sanitizeUntrusted(o, 200).text);
    const label = sanitizeUntrusted(input.label, 200).text;
    const desired = sanitizeUntrusted(input.desiredValue, 200).text;
    const asOnPage = (value: string | null | undefined) => (value ? (options[clean.indexOf(value)] ?? null) : null);

    // Most dropdowns only spell a known value differently: no model, no database.
    const direct = desired ? validateOption(desired, clean) : null;
    if (direct) return { selectedOption: asOnPage(direct), provider: 'rules', model: 'rules' };

    const pickResume = async () => {
      if (!this.prisma.resume?.findFirst) return null;
      const select = { parsedText: true } as const;
      if (input.resumeId) {
        return this.prisma.resume.findFirst({ where: { id: input.resumeId, userId }, select });
      }
      const [tailored, standard] = await Promise.all([
        input.jobId
          ? this.prisma.resume.findFirst({ where: { userId, jobId: input.jobId, kind: 'TAILORED' }, orderBy: { createdAt: 'desc' }, select })
          : null,
        this.prisma.resume.findFirst({ where: { userId, isDefault: true }, select }),
      ]);
      return tailored ?? standard;
    };

    const [provider, profile, resume] = await Promise.all([
      this.getProviderForUser(userId),
      input.profileId ? (this.profilesService.getById(userId, input.profileId) as unknown as Promise<CandidateProfileDto>) : undefined,
      input.profileId || input.resumeId ? pickResume() : null,
    ]);
    const resumeText = resume?.parsedText ?? null;
    const known = profile ? resolveField({ label, fieldType: 'select', options: clean }, profile) : null;
    if (known?.answer) return { selectedOption: asOnPage(known.answer), provider: 'rules', model: 'rules' };
    // Consent, demographics and facts we do not have are the user's to answer, whatever a model would pick.
    if (
      known &&
      !known.needsAi &&
      (known.type === 'consent' || known.type === 'eeo' || known.type === 'yes_no' || (!desired && !resumeText))
    ) {
      return { selectedOption: null, provider: 'rules', model: 'rules' };
    }

    const result = await provider.selectBestOption({
      label,
      desiredValue: desired || known?.known || '',
      options: clean,
      profile,
      resumeText,
    });
    return { selectedOption: asOnPage(result.data.selectedOption), provider: result.provider, model: result.model };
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
/** Page text is cut, not rejected: one very long label must not fail the whole form. */
const clipped = (max: number) => z.string().transform((v) => v.slice(0, max));
const fieldSchema = z
  .object({
    id: z.string().max(300),
    name: clipped(300).optional(),
    label: clipped(400),
    type: z.string().max(40),
    required: z.boolean().optional(),
    placeholder: clipped(300).optional(),
    options: z.array(clipped(300)).transform((v) => v.slice(0, 300)).optional(),
    maxLength: z.number().int().positive().max(100_000).optional(),
    semanticKey: z.string().max(80).optional(),
    selectorHint: clipped(500).optional(),
    value: clipped(1000).optional(),
    currentValue: z.union([clipped(1000), z.boolean()]).optional(),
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
  screenText: clipped(20000).optional(),
  jobTitle: clipped(300).optional(),
  companyName: clipped(300).optional(),
  jobDescription: clipped(30000).optional(),
  fastOnly: z.boolean().optional(),
});
const selectOptionSchema = z.object({
  profileId: uuid.optional(),
  resumeId: uuid.optional(),
  jobId: uuid.optional(),
  label: z.string().max(400),
  desiredValue: z.string().max(400).default(''),
  options: z.array(clipped(300)).transform((v) => v.slice(0, 300)),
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
      resumeId?: string;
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
      fastOnly?: boolean;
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
      resumeId?: string;
      jobId?: string;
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
