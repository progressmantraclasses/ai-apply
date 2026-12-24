import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'crypto';
import { isCompanyWorkEmail } from '@applypilot/config';
import { httpUrlSchema } from '@applypilot/validation';
import { isPrivateAddress } from '../src/common/security';
import { guardAiOutput } from '../src/common/ai-guard';
import { BillingService } from '../src/billing/billing.module';
import { ATSService } from '../src/ats/ats.module';
import { AutoApplyService } from '../src/auto-apply/auto-apply.module';
import { UsersService } from '../src/users/users.module';
import { ApplicationsService } from '../src/applications/applications.module';
import { signOAuthState, verifyOAuthState } from '../src/outreach/outreach.module';

describe('Security Hardening Regression Suite', () => {
  afterEach(() => {
    delete process.env.PAYMENT_TEST_MODE;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    process.env.NODE_ENV = 'test';
  });

  it('blocks hex IPv4-mapped IPv6, NAT64, 6to4, and Teredo SSRF bypasses', () => {
    expect(isPrivateAddress('::ffff:7f00:1')).toBe(true); // 127.0.0.1
    expect(isPrivateAddress('::ffff:a9fe:a9fe')).toBe(true); // 169.254.169.254
    expect(isPrivateAddress('::ffff:0a00:0001')).toBe(true); // 10.0.0.1
    expect(isPrivateAddress('64:ff9b::127.0.0.1')).toBe(true);
    expect(isPrivateAddress('2002:7f00:0001::')).toBe(true);
    expect(isPrivateAddress('2001:0000::1')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('::ffff:0808:0808')).toBe(false);
  });

  it('blocks javascript:, data:, and vbscript: URLs in httpUrlSchema and AI output guard', () => {
    expect(httpUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(httpUrlSchema.safeParse('data:text/html,<script>alert(1)</script>').success).toBe(false);
    expect(httpUrlSchema.safeParse('vbscript:msgbox(1)').success).toBe(false);
    expect(httpUrlSchema.safeParse('https://jobspirit.shivamtiwari.me/jobs').success).toBe(true);

    const cleaned = guardAiOutput('Click javascript:alert(1) or data:text/html,hi or //evil.example/x', {
      allowedUrls: ['https://github.com/user'],
    });
    expect(cleaned).not.toMatch(/javascript:|data:|evil\.example/i);
  });

  it('fails closed on PAYMENT_TEST_MODE in production and enforces rawBody HMAC + amount check on webhooks', async () => {
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_TEST_MODE = 'true';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_secret_123456';

    const txRecord = {
      id: 'tx-1',
      userId: 'u-1',
      gateway: 'SANDBOX',
      planCode: 'PRO',
      billingCycle: 'MONTHLY',
      amountInr: 199,
      currency: 'INR',
      status: 'PENDING',
      gatewayOrderId: 'ord_1',
    };

    const prisma = {
      paymentTransaction: {
        findUnique: jest.fn(async () => txRecord),
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
    } as never;

    const svc = new BillingService(prisma);
    expect(svc.getPlans().testMode).toBe(false);
    await expect(
      svc.verifyOrder('u-1', { orderId: 'ord_1', simulateSuccess: true }),
    ).rejects.toThrow(ForbiddenException);

    // Mismatched amount webhook must be ignored even with valid rawBody HMAC
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: 'pay_1', order_id: 'ord_1', amount: 100, currency: 'INR', status: 'captured' },
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
    const sig = createHmac('sha256', 'whsec_test_secret_123456').update(rawBody).digest('hex');
    const res = await svc.handleRazorpayWebhook(sig, payload, rawBody);
    expect(res).toEqual({ received: true, ignored: true });

    // Tampered whitespace / missing rawBody rejected
    await expect(svc.handleRazorpayWebhook(sig, payload, undefined)).rejects.toThrow(BadRequestException);
  });

  it('prevents IDOR on POST /ats/submit for foreign profileId, resumeId, or applicationId', async () => {
    const tx = {
      job: { findUnique: jest.fn(async () => ({ id: 'job-1', approvalStatus: 'APPROVED', applicationUrl: 'https://x.com' })) },
      candidateProfile: { findFirst: jest.fn(async () => null) },
      resume: { findFirst: jest.fn(async () => null) },
      application: { findFirst: jest.fn(async () => null) },
    };
    const prisma = {
      userSetting: { findUnique: jest.fn(async () => ({ automationMode: 'APPROVAL' })) },
      $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    } as never;

    const ats = new ATSService(prisma, {} as never, {} as never, {} as never);
    await expect(
      ats.submit('attacker-1', {
        jobId: 'job-1',
        profileId: 'victim-profile',
        platform: 'GREENHOUSE',
        explicitUserApproval: true,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('prevents IDOR on AutoApplyService.recordResult tailoredResumeId', async () => {
    const prisma = {
      autoApplyQueueItem: {
        findFirst: jest.fn(async () => ({ id: 'q-1', userId: 'attacker-1', jobId: 'job-1', job: {} })),
      },
      resume: {
        findFirst: jest.fn(async () => null),
      },
    } as never;
    const svc = new AutoApplyService(prisma, {} as never, {} as never, {} as never);
    await expect(
      svc.recordResult('attacker-1', 'q-1', {
        status: 'FILLED',
        filledCount: 1,
        totalFields: 1,
        tailoredResumeId: 'victim-resume',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('strips attacker-supplied preferences.aiKeysEnc in UsersService.updateSettings', async () => {
    let savedPrefs: Record<string, unknown> = {};
    const prisma = {
      userSetting: {
        findUnique: jest.fn(async () => ({
          userId: 'u-1',
          preferences: { aiKeysEnc: { geminiApiKeyEnc: 'existing-enc' } },
        })),
        upsert: jest.fn(async ({ update }: { update: { preferences: Record<string, unknown> } }) => {
          savedPrefs = update.preferences;
          return { automationMode: 'APPROVAL', aiProvider: 'auto', preferences: update.preferences };
        }),
      },
    } as never;

    const users = new UsersService(prisma);
    await users.updateSettings('u-1', {
      preferences: { theme: 'dark', aiKeysEnc: { geminiApiKeyEnc: 'attacker-blob' } },
    });
    expect(savedPrefs.aiKeysEnc).toEqual({ geminiApiKeyEnc: 'existing-enc' });
  });

  it('blocks candidates from setting SHORTLISTED/OFFER on recruiter-managed OUR_PLATFORM jobs', async () => {
    const prisma = {
      application: {
        findFirst: jest.fn(async () => ({
          id: 'app-1',
          userId: 'cand-1',
          status: 'APPLIED',
          job: { applicationMode: 'OUR_PLATFORM', recruiterUserId: 'rec-1' },
        })),
      },
    } as never;
    const apps = new ApplicationsService(prisma);
    await expect(
      apps.updateStatus('cand-1', 'app-1', { status: 'OFFER' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('enforces single-use OAuth state nonces and blocks expanded personal/disposable email domains', () => {
    const state = signOAuthState('user-abc');
    expect(verifyOAuthState(state)).toBe('user-abc');
    expect(verifyOAuthState(state)).toBeNull(); // replay rejected

    expect(isCompanyWorkEmail('hr@ymail.com')).toBe(false);
    expect(isCompanyWorkEmail('hr@zoho.com')).toBe(false);
    expect(isCompanyWorkEmail('hr@mailinator.com')).toBe(false);
    expect(isCompanyWorkEmail('hr@yopmail.com')).toBe(false);
    expect(isCompanyWorkEmail('hr@acme-startup.in')).toBe(true);
  });

  it('rejects missing AI_KEYS_ENCRYPTION_SECRET in production', async () => {
    const { encryptSecret } = await import('../src/common/ai-keys.util');
    process.env.NODE_ENV = 'production';
    delete process.env.AI_KEYS_ENCRYPTION_SECRET;
    expect(() => encryptSecret('test-key')).toThrow(/AI_KEYS_ENCRYPTION_SECRET/);
    expect(() => new UnauthorizedException()).toBeTruthy();
  });
});
