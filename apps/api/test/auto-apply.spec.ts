import { ForbiddenException } from '@nestjs/common';
import { ResumesService } from '../src/resumes/resumes.module';
import { AutoApplyService } from '../src/auto-apply/auto-apply.module';

describe('Auto-Apply & Daily Tailored Resume Quota', () => {
  it('enforces 5/day tailored resume limit for Free & Starter plans and unlimited for Pro & Max', async () => {
    let tailoredCountToday = 5;
    let activePlanCode: 'FREE' | 'STARTER' | 'PRO' | 'MAX' | null = 'FREE';

    const prisma = {
      subscription: {
        findFirst: jest.fn(async () => (activePlanCode && activePlanCode !== 'FREE' ? { planCode: activePlanCode } : null)),
      },
      resume: {
        count: jest.fn(async () => tailoredCountToday),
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
        })),
      },
    } as never;

    const svc = new ResumesService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const freeQuota = await svc.getTailorQuota('user-1');
    expect(freeQuota.planCode).toBe('FREE');
    expect(freeQuota.isUnlimited).toBe(false);
    expect(freeQuota.dailyLimit).toBe(5);
    expect(freeQuota.remaining).toBe(0);
    expect(freeQuota.upgradeRequired).toBe(true);

    await expect(svc.tailor('user-1', 'res-1', 'job-1')).rejects.toThrow(ForbiddenException);

    activePlanCode = 'STARTER';
    const starterQuota = await svc.getTailorQuota('user-1');
    expect(starterQuota.planCode).toBe('STARTER');
    expect(starterQuota.isUnlimited).toBe(false);
    expect(starterQuota.upgradeRequired).toBe(true);

    tailoredCountToday = 14;
    activePlanCode = 'PRO';
    const proQuota = await svc.getTailorQuota('user-1');
    expect(proQuota.planCode).toBe('PRO');
    expect(proQuota.isUnlimited).toBe(true);
    expect(proQuota.dailyLimit).toBeNull();
    expect(proQuota.upgradeRequired).toBe(false);

    activePlanCode = 'MAX';
    const maxQuota = await svc.getTailorQuota('user-1');
    expect(maxQuota.isUnlimited).toBe(true);
    expect(maxQuota.upgradeRequired).toBe(false);
  });

  it('falls back to normal resume or requests upgrade in AutoApplyService.prepareItem when 5/day limit is hit', async () => {
    const queueRow: Record<string, unknown> = {
      id: 'q-1',
      userId: 'user-1',
      jobId: 'job-1',
      profileId: null,
      resumeMode: 'TAILORED',
      resumeId: null,
      tailoredResumeId: null,
      status: 'QUEUED',
      job: {
        id: 'job-1',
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
        usedToday: 5,
        dailyLimit: 5,
        remaining: 0,
        upgradeRequired: true,
      })),
    } as never;

    const profilesSvc = {
      list: jest.fn(async () => [{ id: 'prof-1', fullName: 'Alex Rivera', email: 'alex@example.com', isDefault: true }]),
    } as never;

    const svc = new AutoApplyService(prisma, {} as never, resumesSvc, profilesSvc);

    // 1. With fallbackToNormal: true -> continues with normal resume and flags upgradeSuggested
    const withFallback = await svc.prepareItem('user-1', 'q-1', { fallbackToNormal: true });
    expect(withFallback.upgradeRequired).toBe(false);
    expect(withFallback.usedNormalFallback).toBe(true);
    expect(withFallback.upgradeSuggested).toBe(true);
    expect(withFallback.resume?.id).toBe('res-base');

    // 2. With fallbackToNormal: false -> stops with upgradeRequired and NEEDS_USER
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
          dailyLimit: 5,
          remaining: 5,
          upgradeRequired: false,
        })),
      } as never,
      {
        list: jest.fn(async () => [{ id: 'prof-1', fullName: 'Alex Rivera', email: 'alex@example.com', isDefault: true }]),
      } as never,
    );

    const res = await svc.prepareItem('user-1', 'q-2', { fallbackToNormal: true });
    expect(res.resume).toBeNull();
    expect(res.profile.id).toBe('prof-1');
    expect(res.upgradeRequired).toBe(false);
  });
});
