import { ForbiddenException } from '@nestjs/common';
import { ResumesService } from '../src/resumes/resumes.module';
import { AutoApplyService } from '../src/auto-apply/auto-apply.module';
import { AIService } from '../src/ai/ai.module';
import { encryptSecret } from '../src/common/ai-keys.util';

describe('Auto-Apply, Daily Tailored Resume & Free Autofill Quotas', () => {
  it('enforces 1 distinct tailored job/day (+ up to 3 regenerations/job) on Free & Starter and unlimited on Pro & Max', async () => {
    let tailoredRowsToday: Array<{ id: string; jobId: string | null }> = [{ id: 't-1', jobId: 'job-1' }];
    let jobTailorCount = 1; // already tailored once for job-1
    let activePlanCode: 'FREE' | 'STARTER' | 'PRO' | 'MAX' | null = 'FREE';

    let preferences: Record<string, unknown> = {};
    const prisma = {
      subscription: {
        findFirst: jest.fn(async () =>
          activePlanCode && activePlanCode !== 'FREE' ? { planCode: activePlanCode } : null,
        ),
      },
      userSetting: { findUnique: jest.fn(async () => ({ preferences })) },
      resume: {
        findMany: jest.fn(async () => tailoredRowsToday),
        count: jest.fn(async () => jobTailorCount),
        findFirst: jest.fn(async () => ({
          id: 'res-1',
          userId: 'user-1',
          parsedData: { fullName: 'Alex', skills: ['TypeScript'], experiences: [], educations: [] },
        })),
      },
      job: {
        findUnique: jest.fn(async () => ({
          title: 'SWE Intern',
          companyName: 'Acme',
          description: 'Build TypeScript APIs',
          approvalStatus: 'APPROVED',
        })),
      },
    } as never;

    const svc = new ResumesService(prisma, {} as never, {} as never, {} as never, {} as never);

    // Same job (job-1) with 1 tailor so far -> allowed to regenerate (3 regenerations remaining)
    const sameJobQuota = await svc.getTailorQuota('user-1', 'job-1');
    expect(sameJobQuota.planCode).toBe('FREE');
    expect(sameJobQuota.dailyLimit).toBe(1);
    expect(sameJobQuota.usedToday).toBe(1);
    expect(sameJobQuota.remaining).toBe(0);
    expect(sameJobQuota.jobRegenerationsUsed).toBe(0);
    expect(sameJobQuota.jobRegenerationsRemaining).toBe(3);
    expect(sameJobQuota.canTailorForThisJob).toBe(true);
    expect(sameJobQuota.upgradeRequired).toBe(false);

    // Same job (job-1) after 1 initial + 3 regenerations = 4 -> blocked
    jobTailorCount = 4;
    const exhaustedRegenQuota = await svc.getTailorQuota('user-1', 'job-1');
    expect(exhaustedRegenQuota.jobRegenLimitReached).toBe(true);
    expect(exhaustedRegenQuota.canTailorForThisJob).toBe(false);
    expect(exhaustedRegenQuota.upgradeRequired).toBe(true);
    await expect(svc.tailor('user-1', 'res-1', 'job-1')).rejects.toThrow(ForbiddenException);

    // Different job (job-2) on same day -> blocked because daily job limit is 1
    jobTailorCount = 0;
    const secondJobQuota = await svc.getTailorQuota('user-1', 'job-2');
    expect(secondJobQuota.canTailorForThisJob).toBe(false);
    expect(secondJobQuota.jobRegenLimitReached).toBe(false);
    expect(secondJobQuota.upgradeRequired).toBe(true);
    await expect(svc.tailor('user-1', 'res-1', 'job-2')).rejects.toThrow(ForbiddenException);

    // Starter: 5 a day
    activePlanCode = 'STARTER';
    const starterQuota = await svc.getTailorQuota('user-1', 'job-2');
    expect(starterQuota).toMatchObject({ planCode: 'STARTER', isUnlimited: false, dailyLimit: 5, remaining: 4, canTailorForThisJob: true });
    tailoredRowsToday = Array.from({ length: 5 }, (_, i) => ({ id: `t-${i}`, jobId: `job-x${i}` }));
    expect((await svc.getTailorQuota('user-1', 'job-2')).upgradeRequired).toBe(true);

    // Pro runs on the user's own key: Starter limits without one, then 30 a day and unlimited rewrites
    activePlanCode = 'PRO';
    expect((await svc.getTailorQuota('user-1', 'job-2')).dailyLimit).toBe(5);
    preferences = { aiKeysEnc: { geminiApiKeyEnc: encryptSecret('AIzaTestKey1234567890') } };
    jobTailorCount = 9;
    expect(await svc.getTailorQuota('user-1', 'job-2')).toMatchObject({
      dailyLimit: 30, remaining: 25, jobRegenerationsLimit: null, jobRegenLimitReached: false, canTailorForThisJob: true,
    });
    tailoredRowsToday = Array.from({ length: 30 }, (_, i) => ({ id: `t-${i}`, jobId: `job-x${i}` }));
    expect((await svc.getTailorQuota('user-1', 'job-2')).upgradeRequired).toBe(true);
    expect((await svc.getTailorQuota('user-1', 'job-x3')).canTailorForThisJob).toBe(true);

    // Max: 10 a day on our AI, no limits with the user's own key
    activePlanCode = 'MAX';
    preferences = {};
    jobTailorCount = 0;
    expect(await svc.getTailorQuota('user-1', 'job-2')).toMatchObject({ dailyLimit: 10, isUnlimited: false, upgradeRequired: true });
    preferences = { aiKeysEnc: { geminiApiKeyEnc: encryptSecret('AIzaTestKey1234567890') } };
    expect(await svc.getTailorQuota('user-1', 'job-2')).toMatchObject({ dailyLimit: null, isUnlimited: true, upgradeRequired: false });

    // An own key does not lift the resume limit on the other plans
    activePlanCode = 'STARTER';
    expect((await svc.getTailorQuota('user-1', 'job-2')).dailyLimit).toBe(5);
  });

  it('enforces 5 free autofills without BYOK key, unlimited with BYOK key, and unlimited on Pro/Max', async () => {
    let activePlanCode: 'FREE' | 'STARTER' | 'PRO' | 'MAX' | null = 'FREE';
    let preferences: Record<string, unknown> = {};
    let filledAt = new Date();
    let filledJobs = ['j-1', 'j-2', 'j-3', 'j-4', 'j-5'];

    const prisma = {
      subscription: {
        findFirst: jest.fn(async () =>
          activePlanCode && activePlanCode !== 'FREE' ? { planCode: activePlanCode } : null,
        ),
      },
      userSetting: {
        findUnique: jest.fn(async () => ({ preferences })),
      },
      automationSession: {
        findMany: jest.fn(async () => filledJobs.map((jobId) => ({ jobId, startedAt: filledAt }))),
      },
    } as never;

    const ai = new AIService(prisma, {} as never);

    // 5 distinct filled jobs, no BYOK, Free plan -> blocked on new job j-6, allowed to retry j-1
    const blocked = await ai.getAutofillQuota('user-1', 'j-6');
    expect(blocked.limit).toBe(5);
    expect(blocked.usedCount).toBe(5);
    expect(blocked.remaining).toBe(0);
    expect(blocked.upgradeRequired).toBe(true);
    await expect(ai.authorizeAutofill('user-1', 'j-6')).rejects.toThrow(ForbiddenException);

    const retryExisting = await ai.getAutofillQuota('user-1', 'j-1');
    expect(retryExisting.alreadyFilledJob).toBe(true);
    expect(retryExisting.upgradeRequired).toBe(false);

    // With BYOK Gemini key -> unlimited without needing Pro/Max
    preferences = { aiKeysEnc: { geminiApiKeyEnc: encryptSecret('AIzaTestKey1234567890') } };
    const byokQuota = await ai.getAutofillQuota('user-1', 'j-6');
    expect(byokQuota.isUnlimited).toBe(true);
    expect(byokQuota.hasCustomKey).toBe(true);
    expect(byokQuota.unlimitedReason).toBe('BYOK_KEY');
    expect(byokQuota.upgradeRequired).toBe(false);

    // Pro with the user's own key -> unlimited
    activePlanCode = 'PRO';
    filledJobs = ['j-1', 'j-2', 'j-3', 'j-4', 'j-5', 'j-6', 'j-7'];
    const proQuota = await ai.getAutofillQuota('user-1', 'j-8');
    expect(proQuota.isUnlimited).toBe(true);
    expect(proQuota.unlimitedReason).toBe('BYOK_KEY');
    expect(proQuota.upgradeRequired).toBe(false);

    // Starter 49 and Max 29 a day, counted from today only
    filledJobs = Array.from({ length: 49 }, (_, i) => `d-${i}`);
    preferences = {};
    activePlanCode = 'PRO';
    expect((await ai.getAutofillQuota('user-1', 'new')).limit).toBe(49);
    await expect(ai.authorizeAutofill('user-1', 'new')).rejects.toThrow('Add your own AI key');
    activePlanCode = 'STARTER';
    expect(await ai.getAutofillQuota('user-1', 'new')).toMatchObject({ limit: 49, period: 'day', usedCount: 49, upgradeRequired: true });
    activePlanCode = 'MAX';
    expect(await ai.getAutofillQuota('user-1', 'new')).toMatchObject({ limit: 29, upgradeRequired: true });
    filledAt = new Date(Date.now() - 48 * 3600 * 1000);
    expect(await ai.getAutofillQuota('user-1', 'new')).toMatchObject({ usedCount: 0, remaining: 29, upgradeRequired: false });
  });

  it('falls back to normal resume or requests upgrade in AutoApplyService.prepareItem when 1/day limit is hit', async () => {
    const queueRow: Record<string, unknown> = {
      id: 'q-1',
      userId: 'user-1',
      jobId: 'job-2',
      profileId: null,
      resumeMode: 'TAILORED',
      resumeId: null,
      tailoredResumeId: null,
      status: 'QUEUED',
      job: {
        id: 'job-2',
        title: 'Backend Intern',
        companyName: 'PayCorp',
        description: 'Node.js & PostgreSQL',
        applicationUrl: 'https://boards.greenhouse.io/paycorp/jobs/1',
        atsPlatform: 'GREENHOUSE',
        applicationMode: 'EXTERNAL_URL',
      },
    };

    const baseResume = {
      id: 'res-base',
      userId: 'user-1',
      fileName: 'Alex_Resume.pdf',
      kind: 'ORIGINAL',
      isDefault: true,
      parseStatus: 'COMPLETED',
    };

    const prisma = {
      autoApplyQueueItem: {
        findFirst: jest.fn(async () => queueRow),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...queueRow, ...data })),
      },
      resume: {
        findMany: jest.fn(async () => [baseResume]),
      },
    } as never;

    const resumesSvc = {
      getTailorQuota: jest.fn(async () => ({
        planCode: 'FREE',
        isUnlimited: false,
        usedToday: 1,
        dailyLimit: 1,
        remaining: 0,
        canTailorForThisJob: false,
        jobRegenLimitReached: false,
        upgradeRequired: true,
      })),
    } as never;

    const profilesSvc = {
      list: jest.fn(async () => [
        { id: 'prof-1', fullName: 'Alex Rivera', email: 'alex@example.com', isDefault: true },
      ]),
    } as never;

    const svc = new AutoApplyService(prisma, {} as never, resumesSvc, profilesSvc);

    const withFallback = await svc.prepareItem('user-1', 'q-1', { fallbackToNormal: true });
    expect(withFallback.upgradeRequired).toBe(false);
    expect(withFallback.usedNormalFallback).toBe(true);
    expect(withFallback.upgradeSuggested).toBe(true);
    expect(withFallback.resume?.id).toBe('res-base');

    const withoutFallback = await svc.prepareItem('user-1', 'q-1', { fallbackToNormal: false });
    expect(withoutFallback.upgradeRequired).toBe(true);
    expect(withoutFallback.resume).toBeNull();
    expect(withoutFallback.item.status).toBe('NEEDS_USER');
  });

  it('auto-picks default or no resume cleanly in DEFAULT mode ("nahi toh aise hi")', async () => {
    const queueRow = {
      id: 'q-2',
      userId: 'user-1',
      jobId: 'job-2',
      profileId: 'prof-1',
      resumeMode: 'DEFAULT',
      resumeId: null,
      tailoredResumeId: null,
      status: 'QUEUED',
      job: {
        id: 'job-2',
        title: 'Product Intern',
        companyName: 'CloudCo',
        applicationUrl: 'https://jobs.lever.co/cloudco/abc',
        atsPlatform: 'LEVER',
        applicationMode: 'EXTERNAL_URL',
      },
    };

    const prisma = {
      autoApplyQueueItem: {
        findFirst: jest.fn(async () => queueRow),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...queueRow, ...data })),
      },
      resume: {
        findMany: jest.fn(async () => []),
      },
    } as never;

    const svc = new AutoApplyService(
      prisma,
      {} as never,
      {
        getTailorQuota: jest.fn(async () => ({
          planCode: 'FREE',
          isUnlimited: false,
          usedToday: 0,
          dailyLimit: 1,
          remaining: 1,
          canTailorForThisJob: true,
          upgradeRequired: false,
        })),
      } as never,
      {
        list: jest.fn(async () => [
          { id: 'prof-1', fullName: 'Alex Rivera', email: 'alex@example.com', isDefault: true },
        ]),
      } as never,
    );

    const res = await svc.prepareItem('user-1', 'q-2', { fallbackToNormal: true });
    expect(res.resume).toBeNull();
    expect(res.profile.id).toBe('prof-1');
    expect(res.upgradeRequired).toBe(false);
  });
});
