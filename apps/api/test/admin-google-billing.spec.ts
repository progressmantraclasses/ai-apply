import type { Request } from 'express';
import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHmac } from 'crypto';
import { resolvePlanPricing } from '@applypilot/config';
import { AdminService } from '../src/admin/admin.module';
import { AdminGuard } from '../src/auth/admin.guard';
import { AuthService } from '../src/auth/auth.service';
import { BillingService } from '../src/billing/billing.module';
import { detectClientSurface } from '../src/common/client-surface.interceptor';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('Admin God View, Google Auth & Billing INR Flows', () => {
  it('AdminGuard allows ADMIN role and rejects USER / missing user', () => {
    const guard = new AdminGuard();
    const makeCtx = (user?: Record<string, unknown>) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ user }),
        }),
      }) as unknown as ExecutionContext;

    expect(guard.canActivate(makeCtx({ userId: 'u1', email: 'a@b.com', role: 'ADMIN' }))).toBe(true);
    expect(() => guard.canActivate(makeCtx({ userId: 'u2', email: 'u@b.com', role: 'USER' }))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(makeCtx(undefined))).toThrow(ForbiddenException);
  });

  it('AuthService.adminLogin allows aryan13221322@gmail.com ADMIN and blocks regular users', async () => {
    const adminHash = await bcrypt.hash('Shivam@10389', 10);
    const userHash = await bcrypt.hash('UserPass123!', 10);
    const records: Array<Record<string, unknown>> = [
      {
        id: 'admin-1',
        email: 'aryan13221322@gmail.com',
        passwordHash: adminHash,
        role: 'ADMIN',
        authProvider: 'LOCAL',
        displayName: 'Platform Admin',
        avatarUrl: null,
        isActive: true,
        createdAt: new Date(),
        settings: { automationMode: 'APPROVAL', aiProvider: 'auto', preferences: null },
      },
      {
        id: 'user-1',
        email: 'normal@example.com',
        passwordHash: userHash,
        role: 'USER',
        authProvider: 'LOCAL',
        displayName: 'Regular User',
        avatarUrl: null,
        isActive: true,
        createdAt: new Date(),
        settings: { automationMode: 'APPROVAL', aiProvider: 'auto', preferences: null },
      },
    ];

    const prisma = {
      user: {
        findUnique: jest.fn(async ({ where }: { where: { email?: string; id?: string } }) =>
          records.find((r) => (where.email ? r.email === where.email : r.id === where.id)) ?? null,
        ),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const r = records.find((x) => x.id === where.id);
          if (r) Object.assign(r, data);
          return r;
        }),
      },
      subscription: {
        findFirst: jest.fn(async () => null),
      },
      refreshToken: {
        create: jest.fn(async () => ({ id: 'rt-1' })),
      },
    } as unknown as PrismaService;

    const authService = new AuthService(prisma, new JwtService());

    const adminRes = await authService.adminLogin({
      email: 'aryan13221322@gmail.com',
      password: 'Shivam@10389',
    });
    expect(adminRes.user.email).toBe('aryan13221322@gmail.com');
    expect(adminRes.user.role).toBe('ADMIN');
    expect(adminRes.accessToken).toBeTruthy();

    await expect(
      authService.adminLogin({
        email: 'aryan13221322@gmail.com',
        password: 'WrongPassword!',
      }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      authService.adminLogin({
        email: 'normal@example.com',
        password: 'UserPass123!',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('AuthService.googleSignIn auto-registers new Google users, signs in returning users, and blocks ADMIN', async () => {
    const users: Array<Record<string, unknown>> = [
      {
        id: 'admin-1',
        email: 'aryan13221322@gmail.com',
        passwordHash: 'hashed',
        role: 'ADMIN',
        authProvider: 'LOCAL',
        googleId: null,
        displayName: 'Admin',
        avatarUrl: null,
        isActive: true,
        createdAt: new Date(),
        settings: { automationMode: 'APPROVAL', aiProvider: 'auto', preferences: null },
      },
    ];

    const prisma = {
      user: {
        findUnique: jest.fn(
          async ({ where }: { where: { googleId?: string; email?: string; id?: string } }) =>
            users.find(
              (u) =>
                (where.googleId && u.googleId === where.googleId) ||
                (where.email && u.email === where.email) ||
                (where.id && u.id === where.id),
            ) ?? null,
        ),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const u = users.find((x) => x.id === where.id);
          if (u) Object.assign(u, data);
          return u;
        }),
      },
      subscription: {
        findFirst: jest.fn(async () => null),
      },
      refreshToken: {
        create: jest.fn(async () => ({ id: 'rt-google' })),
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          user: {
            create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
              const created = {
                id: 'google-user-1',
                ...data,
                isActive: true,
                createdAt: new Date(),
                settings: { automationMode: 'APPROVAL', aiProvider: 'auto', preferences: null },
              };
              users.push(created);
              return created;
            }),
          },
        }),
      ),
    } as unknown as PrismaService;

    const authService = new AuthService(prisma, new JwtService());
    const verifySpy = jest.spyOn(authService, 'verifyGoogleCredential');

    // First-time Google user -> auto-registers
    verifySpy.mockResolvedValueOnce({
      sub: 'g-sub-123',
      email: 'new.candidate@gmail.com',
      name: 'New Candidate',
      picture: 'https://example.com/avatar.png',
    });
    const firstSignIn = await authService.googleSignIn({ credential: 'fake-token-1' });
    expect(firstSignIn.isNewUser).toBe(true);
    expect(firstSignIn.user.authProvider).toBe('GOOGLE');
    expect(firstSignIn.user.role).toBe('USER');

    // Existing Google user -> direct sign-in
    verifySpy.mockResolvedValueOnce({
      sub: 'g-sub-123',
      email: 'new.candidate@gmail.com',
      name: 'New Candidate',
      picture: 'https://example.com/avatar2.png',
    });
    const repeatSignIn = await authService.googleSignIn({ credential: 'fake-token-2' });
    expect(repeatSignIn.isNewUser).toBe(false);
    expect(repeatSignIn.user.email).toBe('new.candidate@gmail.com');

    // Admin email trying Google sign-in -> Forbidden
    verifySpy.mockResolvedValueOnce({
      sub: 'g-sub-admin',
      email: 'aryan13221322@gmail.com',
      name: 'Admin Attempt',
    });
    await expect(authService.googleSignIn({ credential: 'fake-token-3' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('resolvePlanPricing matches ₹49, ₹199, ₹299 monthly, yearly, and 3-month pass tiers', () => {
    expect(resolvePlanPricing('STARTER', 'MONTHLY')).toMatchObject({ amountInr: 49, durationDays: 30 });
    expect(resolvePlanPricing('PRO', 'MONTHLY')).toMatchObject({ amountInr: 199, durationDays: 30 });
    expect(resolvePlanPricing('MAX', 'MONTHLY')).toMatchObject({ amountInr: 299, durationDays: 30 });

    expect(resolvePlanPricing('STARTER', 'YEARLY')).toMatchObject({ amountInr: 490, durationDays: 365 });
    expect(resolvePlanPricing('PRO', 'YEARLY')).toMatchObject({ amountInr: 1990, durationDays: 365 });
    expect(resolvePlanPricing('MAX', 'YEARLY')).toMatchObject({ amountInr: 2990, durationDays: 365 });

    expect(resolvePlanPricing('STARTER', 'THREE_MONTH_PASS')).toMatchObject({
      amountInr: 129,
      durationDays: 90,
    });
    expect(resolvePlanPricing('PRO', 'THREE_MONTH_PASS')).toMatchObject({
      amountInr: 499,
      durationDays: 90,
    });
    expect(resolvePlanPricing('MAX', 'THREE_MONTH_PASS')).toMatchObject({
      amountInr: 749,
      durationDays: 90,
    });
  });

  it('BillingService creates sandbox 3-month pass order & verifies payment or Razorpay HMAC signature', async () => {
    const oldRzpId = process.env.RAZORPAY_KEY_ID;
    const oldRzpSec = process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    process.env.PAYMENT_TEST_MODE = 'true';

    const txs: Array<Record<string, unknown>> = [];
    const subs: Array<Record<string, unknown>> = [];

    const prisma = {
      paymentTransaction: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `tx-${txs.length + 1}`, createdAt: new Date(), ...data };
          txs.push(row);
          return row;
        }),
        findUnique: jest.fn(async ({ where }: { where: { id?: string; gatewayOrderId?: string } }) =>
          txs.find((t) =>
            where.id ? t.id === where.id : t.gatewayOrderId === where.gatewayOrderId,
          ) ?? null,
        ),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const t = txs.find((x) => x.id === where.id);
          if (t) Object.assign(t, data);
          return t;
        }),
        updateMany: jest.fn(async ({ where, data }: { where: { id: string; status?: string }; data: Record<string, unknown> }) => {
          const t = txs.find((x) => x.id === where.id && (!where.status || x.status === where.status));
          if (!t) return { count: 0 };
          Object.assign(t, data);
          return { count: 1 };
        }),
      },
      subscription: {
        updateMany: jest.fn(async () => ({ count: 0 })),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const sub = { id: `sub-${subs.length + 1}`, ...data };
          subs.push(sub);
          return sub;
        }),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
          subs.find((s) => s.id === where.id) ?? null,
        ),
      },
      notification: {
        create: jest.fn(async () => ({ id: 'notif-1' })),
      },
      $transaction: jest.fn(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma)),
    } as unknown as PrismaService;

    const billing = new BillingService(prisma);

    // 1. Sandbox 3-Month PRO Pass flow
    const order = await billing.createOrder('u-1', {
      planCode: 'PRO',
      billingCycle: 'THREE_MONTH_PASS',
    });
    expect(order.amountInr).toBe(499);
    expect(order.durationDays).toBe(90);
    expect(order.gateway).toBe('SANDBOX');

    const verified = await billing.verifyOrder('u-1', {
      orderId: order.orderId,
      simulateSuccess: true,
    });
    expect(verified.verified).toBe(true);
    expect(verified.subscription?.planCode).toBe('PRO');
    expect(verified.subscription?.billingCycle).toBe('THREE_MONTH_PASS');
    expect(verified.subscription?.autoRenew).toBe(false);

    // 2. Razorpay signature verification check
    process.env.RAZORPAY_KEY_ID = 'rzp_test_123';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_abc';
    txs.push({
      id: 'tx-rzp',
      userId: 'u-1',
      gateway: 'RAZORPAY',
      planCode: 'STARTER',
      billingCycle: 'MONTHLY',
      amountInr: 49,
      currency: 'INR',
      status: 'PENDING',
      gatewayOrderId: 'order_rzp_001',
    });

    const sig = createHmac('sha256', 'rzp_secret_abc')
      .update('order_rzp_001|pay_rzp_001')
      .digest('hex');

    const origFetch = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        order_id: 'order_rzp_001',
        amount: 4900,
        currency: 'INR',
        status: 'captured',
      }),
    })) as unknown as typeof fetch;

    const rzpVerified = await billing.verifyOrder('u-1', {
      orderId: 'order_rzp_001',
      paymentId: 'pay_rzp_001',
      signature: sig,
    });
    global.fetch = origFetch;
    expect(rzpVerified.verified).toBe(true);
    expect(rzpVerified.subscription?.amountInr).toBe(49);

    if (oldRzpId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = oldRzpId;
    if (oldRzpSec === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = oldRzpSec;
  });

  it('detectClientSurface distinguishes Extension vs Web requests & AdminService.getUserDossier reports surface activity', async () => {
    expect(
      detectClientSurface({
        headers: { 'x-applypilot-client': 'extension' },
        originalUrl: '/api/v1/profiles',
      } as unknown as Request),
    ).toBe('EXTENSION');

    expect(
      detectClientSurface({
        headers: { origin: 'chrome-extension://abcdef12345' },
        originalUrl: '/api/v1/auth/me',
      } as unknown as Request),
    ).toBe('EXTENSION');

    expect(
      detectClientSurface({
        headers: { 'x-applypilot-client': 'web', origin: 'http://localhost:3000' },
        originalUrl: '/api/v1/resumes',
      } as unknown as Request),
    ).toBe('WEB');

    const now = new Date();
    const prisma = {
      user: {
        findUnique: jest.fn(async () => ({
          id: 'u-god',
          email: 'candidate@gmail.com',
          role: 'USER',
          authProvider: 'GOOGLE',
          googleId: 'g-1',
          displayName: 'Candidate',
          avatarUrl: null,
          isActive: true,
          lastLoginAt: now,
          lastWebSeenAt: now,
          lastExtensionSeenAt: now,
          lastClientSurface: 'EXTENSION',
          createdAt: now,
          updatedAt: now,
          settings: { automationMode: 'APPROVAL', aiProvider: 'gemini', preferences: null },
          profiles: [],
          resumes: [],
          subscriptions: [],
          payments: [],
          applications: [],
          automationSessions: [
            {
              id: 'sess-1',
              platform: 'LINKEDIN',
              sessionStatus: 'FILLED',
              executionLog: { filledCount: 14 },
              startedAt: now,
              completedAt: now,
              job: { title: 'SWE', companyName: 'Acme' },
            },
          ],
          jobMatches: [],
          notifications: [],
          aiGenerations: [],
          _count: {
            profiles: 1,
            resumes: 1,
            applications: 1,
            automationSessions: 1,
            aiGenerations: 2,
            jobMatches: 3,
            payments: 0,
          },
        })),
      },
      refreshToken: {
        count: jest.fn(async () => 2),
      },
    } as unknown as PrismaService;

    const adminService = new AdminService(prisma);
    const dossier = await adminService.getUserDossier('u-god');
    expect(dossier.clientSurface.activeWebNow).toBe(true);
    expect(dossier.clientSurface.activeExtensionNow).toBe(true);
    expect(dossier.clientSurface.usesExtension).toBe(true);
    expect(dossier.clientSurface.extensionPlatforms).toEqual(['LINKEDIN']);
    expect(dossier.activeRefreshTokensCount).toBe(2);
  });

  it('AdminService.listUsers uses keyset cursor pagination & getGlobalActivity merges unified timeline', async () => {
    const t1 = new Date('2026-12-09T10:00:00Z');
    const t2 = new Date('2026-12-09T09:50:00Z');
    const t3 = new Date('2026-12-09T09:40:00Z');

    const usersRows = Array.from({ length: 6 }, (_, i) => ({
      id: `user-${i + 1}`,
      email: `user${i + 1}@example.com`,
      role: 'USER',
      authProvider: 'GOOGLE',
      displayName: `User ${i + 1}`,
      avatarUrl: null,
      isActive: true,
      lastLoginAt: t1,
      lastWebSeenAt: t1,
      lastExtensionSeenAt: i === 0 ? t1 : null,
      lastClientSurface: i === 0 ? 'EXTENSION' : 'WEB',
      createdAt: new Date(t1.getTime() - i * 60_000),
      settings: { aiProvider: 'gemini', preferences: null },
      subscriptions: [],
    }));

    const prisma = {
      user: {
        findMany: jest.fn(async ({ take }: { take?: number }) =>
          typeof take === 'number' ? usersRows.slice(0, take) : usersRows,
        ),
        count: jest.fn(async () => 6),
      },
      $queryRaw: jest.fn(async () => [{ reltuples: 1_050_000 }]),
      application: {
        groupBy: jest.fn(async () => [{ userId: 'user-1', _count: { _all: 4 } }]),
        findMany: jest.fn(async () => [
          {
            id: 'app-1',
            status: 'APPLIED',
            sourcePlatform: 'LINKEDIN',
            applicationUrl: 'https://linkedin.com/jobs/1',
            createdAt: t2,
            user: { id: 'user-1', email: 'user1@example.com' },
            job: { title: 'Backend Intern', companyName: 'Acme' },
          },
        ]),
      },
      automationSession: {
        groupBy: jest.fn(async () => [{ userId: 'user-1', _count: { _all: 3 } }]),
        findMany: jest.fn(async () => [
          {
            id: 'sess-1',
            platform: 'WORKDAY',
            sessionStatus: 'FILLED',
            executionLog: { filledCount: 18 },
            startedAt: t1,
            user: { id: 'user-1', email: 'user1@example.com' },
            job: { title: 'SWE Intern', companyName: 'Corp' },
          },
        ]),
      },
      aiGeneration: {
        groupBy: jest.fn(async () => []),
        findMany: jest.fn(async () => [
          {
            id: 'ai-1',
            provider: 'gemini',
            model: 'gemini-2.5-flash',
            taskType: 'AUTOFILL_MAP',
            inputMetadata: { fields: 12 },
            createdAt: t3,
            user: { id: 'user-1', email: 'user1@example.com' },
          },
        ]),
      },
      resume: { groupBy: jest.fn(async () => []) },
      paymentTransaction: { findMany: jest.fn(async () => []) },
      job: { findMany: jest.fn(async () => []) },
    } as unknown as PrismaService;

    const adminService = new AdminService(prisma);

    const page = await adminService.listUsers({ limit: 5 });
    expect(page.items).toHaveLength(5);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBeTruthy();
    expect(page.totalEstimated).toBe(1_050_000);
    expect(page.estimated).toBe(true);
    expect(page.items[0].counts.applications).toBe(4);
    expect(page.items[0].counts.automationSessions).toBe(3);

    const feed = await adminService.getGlobalActivity({ type: 'ALL', limit: 15 });
    expect(feed.events.length).toBeGreaterThanOrEqual(4);
    expect(feed.events.some((e) => e.type === 'EXTENSION_AUTOFILL' && e.surface === 'EXTENSION')).toBe(
      true,
    );
    expect(feed.events.some((e) => e.type === 'APPLICATION')).toBe(true);
    expect(feed.events.some((e) => e.type === 'AI_CALL')).toBe(true);
    expect(feed.events.some((e) => e.type === 'USER_SIGNUP')).toBe(true);
    for (let idx = 1; idx < feed.events.length; idx++) {
      expect(Date.parse(feed.events[idx - 1].timestamp)).toBeGreaterThanOrEqual(
        Date.parse(feed.events[idx].timestamp),
      );
    }

    const appOnly = await adminService.getGlobalActivity({ type: 'APPLICATION', limit: 10 });
    expect(appOnly.events.every((e) => e.type === 'APPLICATION')).toBe(true);
  });
});
