import { BadRequestException, ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ADMIN_SYNC_ATS_PLATFORMS, isCompanyWorkEmail } from '@applypilot/config';
import { AdminService } from '../src/admin/admin.module';
import { AuthService } from '../src/auth/auth.service';
import { RecruiterGuard } from '../src/auth/recruiter.guard';
import { detectCareerPageMeta, JobSourcesService } from '../src/job-sources/job-sources.module';
import { JobsService } from '../src/jobs/jobs.module';
import { MailerService } from '../src/mailer/mailer.module';
import { RecruiterService } from '../src/recruiter/recruiter.module';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('Recruiter Auth, Minimum ₹20k Stipend & Multi-ATS Sync (No Internshala)', () => {
  it('validates company work emails and blocks personal webmail domains', () => {
    expect(isCompanyWorkEmail('founder@acme.io')).toBe(true);
    expect(isCompanyWorkEmail('hiring@razorpay.com')).toBe(true);
    expect(isCompanyWorkEmail('user@gmail.com')).toBe(false);
    expect(isCompanyWorkEmail('user@yahoo.co.in')).toBe(false);
    expect(isCompanyWorkEmail('user@outlook.com')).toBe(false);
    expect(isCompanyWorkEmail('user@proton.me')).toBe(false);
  });

  it('RecruiterGuard permits RECRUITER and ADMIN roles only', () => {
    const guard = new RecruiterGuard();
    const ctx = (role?: string) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }) }) as unknown as ExecutionContext;

    expect(guard.canActivate(ctx('RECRUITER'))).toBe(true);
    expect(guard.canActivate(ctx('ADMIN'))).toBe(true);
    expect(() => guard.canActivate(ctx('USER'))).toThrow();
    expect(() => guard.canActivate(ctx(undefined))).toThrow();
  });

  it('AuthService blocks recruiter creation without OTP and allows multiple OTP-verified accounts on same @company domain', async () => {
    const users: Array<Record<string, unknown>> = [];
    const prisma = {
      user: {
        findMany: jest.fn(async ({ where }: { where: { companyDomain?: string; role?: string } }) =>
          users.filter(
            (u) => u.companyDomain === where.companyDomain && u.role === where.role,
          ),
        ),
        findUnique: jest.fn(async ({ where }: { where: { email?: string } }) =>
          users.find((u) => u.email === where.email) ?? null,
        ),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const found = users.find((u) => u.id === where.id);
          Object.assign(found!, data);
          return found;
        }),
      },
      refreshToken: { create: jest.fn(async () => ({ id: 'rt-1' })) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          user: {
            create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
              const row = {
                id: `rec-${users.length + 1}`,
                ...data,
                isActive: true,
                createdAt: new Date(),
                settings: { automationMode: 'APPROVAL', aiProvider: 'auto', preferences: null },
              };
              users.push(row);
              return row;
            }),
          },
        }),
      ),
    } as unknown as PrismaService;

    const auth = new AuthService(prisma, new JwtService());

    // Personal email rejected
    await expect(
      auth.recruiterAuth({ email: 'random@gmail.com', password: 'Password123!' }),
    ).rejects.toThrow(BadRequestException);

    // Password-only recruiter creation without OTP rejected
    await expect(
      auth.recruiterAuth({ email: 'founder@zestai.in', password: 'Password123!', mode: 'register' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      auth.recruiterAuth({ email: 'founder@zestai.in', password: 'Password123!', mode: 'auto' }),
    ).rejects.toThrow(BadRequestException);

    // First recruiter created via OTP verification
    const otp1 = await auth.requestRecruiterOtp({ email: 'founder@zestai.in', purpose: 'register' });
    const first = await auth.verifyRecruiterOtp({
      email: 'founder@zestai.in',
      otp: otp1.devOtp as string,
      purpose: 'register',
      companyName: 'ZestAI',
    });
    expect(first.user.role).toBe('RECRUITER');
    expect(first.user.companyDomain).toBe('zestai.in');

    const check = await auth.checkRecruiterDomain('hr@zestai.in');
    expect(check.validCompanyEmail).toBe(true);
    // Public domain check must not enumerate existing colleagues' emails
    expect(check.existingRecruiters).toEqual([]);

    // Second recruiter on same @company domain created via OTP and sees founder@zestai.in once verified
    const otp2 = await auth.requestRecruiterOtp({ email: 'hr@zestai.in', purpose: 'register' });
    const second = await auth.verifyRecruiterOtp({
      email: 'hr@zestai.in',
      otp: otp2.devOtp as string,
      purpose: 'register',
    });
    expect(second.user.role).toBe('RECRUITER');
    expect(second.sameDomainRecruiters.map((r) => r.email)).toContain('founder@zestai.in');
  }, 20000);

  it('RecruiterService enforces minimum ₹20,000 stipend and supports OUR_PLATFORM / EXTERNAL_PORTAL', async () => {
    const prisma = {
      user: {
        findUnique: jest.fn(async () => ({
          id: 'rec-1',
          email: 'hr@zestai.in',
          role: 'RECRUITER',
          companyDomain: 'zestai.in',
          companyName: 'ZestAI',
          displayName: 'HR',
        })),
      },
      jobSource: {
        findFirst: jest.fn(async () => ({ id: 'src-manual', sourceType: 'MANUAL' })),
      },
      job: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'job-rec-1',
          ...data,
        })),
      },
    } as unknown as PrismaService;

    const recruiterService = new RecruiterService(prisma);

    await expect(
      recruiterService.postJob('rec-1', {
        title: 'Low Stipend Intern',
        description: 'Should fail under 20k rule',
        salaryMin: 15000,
        applicationMode: 'OUR_PLATFORM',
      }),
    ).rejects.toThrow(BadRequestException);

    const created = (await recruiterService.postJob('rec-1', {
      title: 'Backend Engineer Intern',
      description: 'TypeScript + NestJS + PostgreSQL backend internship',
      salaryMin: 25000,
      salaryMax: 35000,
      applicationMode: 'OUR_PLATFORM',
      customQuestions: [
        {
          id: 'q-1',
          label: 'Why do you want to join ZestAI?',
          type: 'PARAGRAPH',
          required: true,
        },
        {
          id: 'q-2',
          label: 'Rate your TypeScript skills',
          type: 'LINEAR_SCALE',
          required: true,
          scaleMin: 1,
          scaleMax: 5,
        },
      ],
    })) as Record<string, unknown>;

    expect(created.salaryMin).toBe(25000);
    expect(created.applicationMode).toBe('OUR_PLATFORM');
    expect(created.atsPlatform).toBe('RECRUITER_DIRECT');
    expect(Array.isArray(created.customQuestions)).toBe(true);
    expect((created.customQuestions as unknown[]).length).toBe(2);
  });

  it('RecruiterService scopes listJobs strictly to recruiter postings and computes applicant match analysis', async () => {
    let capturedWhere: Record<string, unknown> | null = null;
    const prisma = {
      user: {
        findUnique: jest.fn(async () => ({
          id: 'rec-1',
          email: 'hr@zestai.in',
          role: 'RECRUITER',
          companyDomain: 'zestai.in',
          companyName: 'ZestAI',
          displayName: 'HR',
        })),
      },
      job: {
        findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
          capturedWhere = where;
          return [];
        }),
        count: jest.fn(async () => 0),
        findUnique: jest.fn(async () => ({
          id: 'job-1',
          title: 'TypeScript Backend Intern',
          description: 'Need TypeScript, NestJS, PostgreSQL and Docker',
          location: 'Remote',
          workMode: 'Remote',
          approvalStatus: 'APPROVED',
          recruiterUserId: 'rec-1',
          recruiter: { companyDomain: 'zestai.in' },
        })),
      },
      application: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [
          {
            id: 'app-1',
            status: 'APPLIED',
            createdAt: new Date(),
            submittedAt: new Date(),
            user: { id: 'u-1', email: 'cand@test.com', displayName: 'Cand' },
            profile: {
              fullName: 'Rohan',
              email: 'cand@test.com',
              phone: '9999999999',
              location: 'Bengaluru',
              linkedinUrl: 'https://linkedin.com/in/rohan',
              githubUrl: 'https://github.com/rohan',
              portfolioUrl: null,
              currentDesignation: 'Student',
              experienceYears: 1,
              expectedSalary: '30000',
              noticePeriod: 'Immediate',
              profileSkills: [{ skill: { name: 'TypeScript' } }, { skill: { name: 'Docker' } }],
            },
            resume: { id: 'res-1', fileName: 'Rohan.pdf', fileType: 'application/pdf' },
            answers: [{ id: 'a-1', question: 'Why ZestAI?', questionType: 'PARAGRAPH', answer: 'Love building APIs', createdAt: new Date() }],
          },
        ]),
      },
    } as unknown as PrismaService;

    const recruiterService = new RecruiterService(prisma);
    await recruiterService.listJobs('rec-1', { scope: 'MY_COMPANY' });
    expect(JSON.stringify(capturedWhere)).toContain('recruiterUserId');

    const result = await recruiterService.getJobApplicants('rec-1', 'job-1');
    expect(result.analytics.totalApplicants).toBe(1);
    expect(result.analytics.avgMatchScore).toBeGreaterThan(0);
    expect(result.applications[0].analysis.matchedSkills).toEqual(expect.arrayContaining(['typescript', 'docker']));
    expect(result.applications[0].answers[0].answer).toBe('Love building APIs');
  });

  it('JobSourcesService excludes INTERNSHALA from multi-ATS sync', async () => {
    expect(ADMIN_SYNC_ATS_PLATFORMS.some((p) => p.platform === 'INTERNSHALA')).toBe(false);

    const jobSources = new JobSourcesService();
    await expect(
      jobSources.syncFromAtsOrUrl({
        platform: 'INTERNSHALA',
        careerUrl: 'https://internshala.com/internships',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      jobSources.syncFromAtsOrUrl({
        platform: 'CUSTOM_CAREER_URL',
        careerUrl: 'https://internshala.com/jobs/detail/xyz',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('AuthService supports Recruiter Email + OTP profile creation and login while blocking personal email', async () => {
    const users: Array<Record<string, unknown>> = [];
    const prisma = {
      user: {
        findMany: jest.fn(async ({ where }: { where: { companyDomain?: string; role?: string } }) =>
          users.filter(
            (u) => u.companyDomain === where.companyDomain && u.role === where.role,
          ),
        ),
        findUnique: jest.fn(async ({ where }: { where: { email?: string } }) =>
          users.find((u) => u.email === where.email) ?? null,
        ),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const found = users.find((u) => u.id === where.id);
          Object.assign(found!, data);
          return found;
        }),
      },
      refreshToken: { create: jest.fn(async () => ({ id: 'rt-otp' })) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          user: {
            create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
              const row = {
                id: `rec-otp-${users.length + 1}`,
                ...data,
                isActive: true,
                createdAt: new Date(),
                settings: { automationMode: 'APPROVAL', aiProvider: 'auto', preferences: null },
              };
              users.push(row);
              return row;
            }),
          },
        }),
      ),
    } as unknown as PrismaService;

    const auth = new AuthService(prisma, new JwtService());

    await expect(
      auth.requestRecruiterOtp({ email: 'candidate@gmail.com', purpose: 'register' }),
    ).rejects.toThrow(BadRequestException);

    // Register via OTP creates recruiter profile
    const reqReg = await auth.requestRecruiterOtp({ email: 'talent@kiranatech.in', purpose: 'register' });
    expect(reqReg.sent).toBe(true);
    expect(reqReg.devOtp).toMatch(/^\d{6}$/);

    await expect(
      auth.verifyRecruiterOtp({ email: 'talent@kiranatech.in', otp: '000000', purpose: 'register' }),
    ).rejects.toThrow();

    const verifiedReg = await auth.verifyRecruiterOtp({
      email: 'talent@kiranatech.in',
      otp: reqReg.devOtp as string,
      purpose: 'register',
      fullName: 'Aryan',
      companyName: 'KiranaTech',
    });
    expect(verifiedReg.user.role).toBe('RECRUITER');
    expect(verifiedReg.user.companyName).toBe('KiranaTech');

    // Login via OTP for the newly created recruiter profile
    const reqLogin = await auth.requestRecruiterOtp({ email: 'talent@kiranatech.in', purpose: 'login' });
    const verifiedLogin = await auth.verifyRecruiterOtp({
      email: 'talent@kiranatech.in',
      otp: reqLogin.devOtp as string,
      purpose: 'login',
    });
    expect(verifiedLogin.isNewUser).toBe(false);
    expect(verifiedLogin.user.role).toBe('RECRUITER');
  });

  it('JobSourcesService syncBulkWithoutLink filters jobs by keyword/location/remote without requiring URLs and blocks Internshala', async () => {
    const jobSources = new JobSourcesService();

    await expect(
      jobSources.syncBulkWithoutLink({ platform: 'INTERNSHALA' }),
    ).rejects.toThrow(BadRequestException);

    jest.spyOn(jobSources, 'fetchPublicBoard').mockImplementation(async (_platform, token) => [
      {
        externalJobId: `${token}-1`,
        companyName: token,
        title: 'Backend Software Engineer Intern',
        description: 'Node.js internship role',
        location: 'Bengaluru, India (Remote)',
        applicationUrl: `https://boards.greenhouse.io/${token}/jobs/1`,
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
      },
      {
        externalJobId: `${token}-2`,
        companyName: token,
        title: 'Senior Accountant',
        description: 'Finance role',
        location: 'New York, US',
        applicationUrl: `https://boards.greenhouse.io/${token}/jobs/2`,
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
      },
    ]);

    const res = await jobSources.syncBulkWithoutLink({
      platform: 'GREENHOUSE',
      boardTokens: ['razorpay'],
      keyword: 'Backend',
      location: 'India',
      remoteOnly: true,
      employmentType: 'INTERNSHIP',
    });

    expect(res.boardsScanned).toBe(1);
    expect(res.fetchedTotal).toBe(2);
    expect(res.matchedCount).toBe(1);
    expect(res.jobs[0].title).toBe('Backend Software Engineer Intern');
    expect(res.jobs[0].workMode).toBe('Remote');
    expect(res.jobs[0].employmentType).toBe('Internship');
  });

  it('MailerService detects SMTP configuration and delivers recruiter OTP emails', async () => {
    const prevHost = process.env.SMTP_HOST;
    const prevPort = process.env.SMTP_PORT;
    const prevSecure = process.env.SMTP_SECURE;
    const prevUser = process.env.SMTP_USER;
    const prevPass = process.env.SMTP_PASS;

    try {
      delete process.env.SMTP_HOST;
      delete process.env.SMTP_SECURE;
      const mailer = new MailerService();
      expect(mailer.getStatus().driver).toBe('CONSOLE_DEV');

      process.env.SMTP_HOST = 'smtp.example.com';
      process.env.SMTP_PORT = '465';
      process.env.SMTP_USER = 'noreply@example.com';
      process.env.SMTP_PASS = 'secret';

      const status = mailer.getStatus();
      expect(status.configured).toBe(true);
      expect(status.driver).toBe('SMTP');
      expect(status.secure).toBe(true);

      const sendMailMock = jest.fn(async () => ({ messageId: '<msg-1@example.com>' }));
      jest.spyOn(mailer as unknown as { getTransporter: () => unknown }, 'getTransporter').mockReturnValue({
        sendMail: sendMailMock,
      });

      const res = await mailer.sendRecruiterOtpEmail({
        to: 'hr@zestai.in',
        otp: '654321',
        companyDomain: 'zestai.in',
        purpose: 'register',
      });
      expect(res.delivery).toBe('SMTP');
      expect(res.messageId).toBe('<msg-1@example.com>');
      expect(sendMailMock).toHaveBeenCalledTimes(1);
    } finally {
      if (prevHost === undefined) delete process.env.SMTP_HOST;
      else process.env.SMTP_HOST = prevHost;
      if (prevPort === undefined) delete process.env.SMTP_PORT;
      else process.env.SMTP_PORT = prevPort;
      if (prevSecure === undefined) delete process.env.SMTP_SECURE;
      else process.env.SMTP_SECURE = prevSecure;
      if (prevUser === undefined) delete process.env.SMTP_USER;
      else process.env.SMTP_USER = prevUser;
      if (prevPass === undefined) delete process.env.SMTP_PASS;
      else process.env.SMTP_PASS = prevPass;
    }
  });

  it('JobSourcesService scrapeCareerUrlListings auto-detects ATS boards and excludes Internshala', async () => {
    const jobSources = new JobSourcesService();
    await expect(
      jobSources.scrapeCareerUrlListings('https://internshala.com/jobs'),
    ).rejects.toThrow(BadRequestException);

    const spy = jest.spyOn(jobSources, 'fetchPublicBoard').mockResolvedValue([
      {
        externalJobId: 'gh-99',
        companyName: 'stripe',
        title: 'Backend Engineer',
        description: 'Distributed systems',
        applicationUrl: 'https://boards.greenhouse.io/stripe/jobs/99',
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
      },
    ]);

    const scraped = await jobSources.scrapeCareerUrlListings('https://boards.greenhouse.io/stripe');
    expect(spy).toHaveBeenCalledWith('GREENHOUSE', 'stripe', 'Stripe');
    expect(scraped).toHaveLength(1);
    expect(scraped[0].title).toBe('Backend Engineer');
  });

  it('AuthService supports Candidate Email + OTP sign-in/auto-signup, tracks EXTENSION surface, and blocks ADMIN OTP', async () => {
    const users: any[] = [
      {
        id: 'admin-1',
        email: 'admin@applypilot.local',
        role: 'ADMIN',
        isActive: true,
        authProvider: 'LOCAL',
        displayName: 'Admin',
        createdAt: new Date(),
        settings: null,
      },
    ];
    const prismaMock = {
      user: {
        findUnique: jest.fn(async ({ where }: any) => users.find((u) => u.email === where.email) ?? null),
        create: jest.fn(async ({ data }: any) => {
          const created = {
            id: `cand-${users.length + 1}`,
            email: data.email,
            role: data.role ?? 'USER',
            authProvider: data.authProvider ?? 'LOCAL',
            displayName: data.displayName ?? null,
            lastClientSurface: data.lastClientSurface ?? null,
            lastExtensionSeenAt: data.lastExtensionSeenAt ?? null,
            isActive: true,
            createdAt: new Date(),
            settings: { automationMode: 'APPROVAL', aiProvider: 'auto' },
          };
          users.push(created);
          return created;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const found = users.find((u) => u.id === where.id);
          Object.assign(found, data);
          return found;
        }),
      },
      refreshToken: { create: jest.fn(async () => ({ id: 'rt-cand' })) },
      subscription: { findFirst: jest.fn(async () => null) },
      $transaction: jest.fn(async (cb: any) => cb(prismaMock)),
    } as unknown as PrismaService;

    const auth = new AuthService(prismaMock, new JwtService({ secret: 'test-secret' }));

    // Admin must be blocked from candidate OTP
    await expect(
      auth.requestCandidateOtp({ email: 'admin@applypilot.local', purpose: 'login' }),
    ).rejects.toThrow(ForbiddenException);

    // Login-only OTP fails if candidate doesn't exist yet
    await expect(
      auth.requestCandidateOtp({ email: 'fresh@gmail.com', purpose: 'login' }),
    ).rejects.toThrow(BadRequestException);

    // Extension OTP request with purpose='auto' succeeds and returns devOtp in CONSOLE_DEV mode
    const req1 = await auth.requestCandidateOtp({ email: 'fresh@gmail.com', purpose: 'auto' });
    expect(req1.existingAccount).toBe(false);
    expect(req1.devOtp).toMatch(/^\d{6}$/);

    // Wrong OTP fails
    await expect(
      auth.verifyCandidateOtp({
        email: 'fresh@gmail.com',
        otp: '000000',
        purpose: 'auto',
        clientSurface: 'EXTENSION',
      }),
    ).rejects.toThrow('Invalid 6-digit OTP code');

    // Valid OTP auto-creates candidate account and marks EXTENSION surface
    const verified1 = await auth.verifyCandidateOtp({
      email: 'fresh@gmail.com',
      otp: req1.devOtp as string,
      purpose: 'auto',
      fullName: 'Aryan Tiwari',
      clientSurface: 'EXTENSION',
    });
    expect(verified1.isNewUser).toBe(true);
    expect(verified1.user.role).toBe('USER');
    expect(verified1.user.displayName).toBe('Aryan Tiwari');
    expect(verified1.accessToken).toBeTruthy();
    expect(users[1].lastClientSurface).toBe('EXTENSION');

    // Subsequent login OTP recognizes existing account and logs in
    const req2 = await auth.requestCandidateOtp({ email: 'fresh@gmail.com', purpose: 'login' });
    expect(req2.existingAccount).toBe(true);
    const verified2 = await auth.verifyCandidateOtp({
      email: 'fresh@gmail.com',
      otp: req2.devOtp as string,
      purpose: 'login',
      clientSurface: 'WEB',
    });
    expect(verified2.isNewUser).toBe(false);
    expect(users[1].lastClientSurface).toBe('WEB');
  });

  it('JobSourcesService supports intern category presets, posted date filters, and zero-duplicate batch sync', async () => {
    const jobSources = new JobSourcesService();
    const now = Date.now();
    const twoDaysAgo = new Date(now - 2 * 86400_000).toISOString();
    const twentyDaysAgo = new Date(now - 20 * 86400_000).toISOString();

    jest.spyOn(jobSources, 'fetchPublicBoard').mockImplementation(async (_plat, token) => [
      {
        externalJobId: `${token}-1`,
        companyName: 'Razorpay',
        title: 'AI / ML Engineer Intern',
        description: 'Build LLM pipelines',
        location: 'Bengaluru',
        applicationUrl: 'https://boards.greenhouse.io/razorpay/jobs/101?utm_source=linkedin',
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
        postedAt: twoDaysAgo,
      },
      {
        externalJobId: `${token}-1-dupe`,
        companyName: 'Razorpay',
        title: 'AI / ML Engineer Intern',
        description: 'Duplicate listing from secondary feed with tracking ref',
        location: 'Bengaluru',
        applicationUrl: 'https://boards.greenhouse.io/razorpay/jobs/101?ref=arbeitnow',
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
        postedAt: twoDaysAgo,
      },
      {
        externalJobId: `${token}-2`,
        companyName: 'Razorpay',
        title: 'Product Analyst Intern',
        description: 'SQL and funnel analytics',
        location: 'Remote',
        applicationUrl: 'https://boards.greenhouse.io/razorpay/jobs/102',
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
        postedAt: twentyDaysAgo,
      },
    ]);

    const res = await jobSources.syncBulkWithoutLink({
      platform: 'GREENHOUSE',
      boardTokens: ['razorpay'],
      categories: ['AIML_INTERN', 'PRODUCT_ANALYST_INTERN'],
      employmentType: 'INTERNSHIP',
      postedWithinDays: 7,
    });

    // Old Product Analyst Intern (20 days ago) excluded by 7-day date filter, duplicate AI/ML URL removed!
    expect(res.matchedCount).toBe(1);
    expect(res.inBatchDuplicatesRemoved).toBe(1);
    expect(res.jobs[0].title).toBe('AI / ML Engineer Intern');
    expect(res.jobs[0].syncGroup).toBe('AI / ML Intern');
  });

  it('JobsService.saveScrapedJobs prevents DB duplicates across re-syncs', async () => {
    const stored: Array<Record<string, any>> = [];
    const prisma = {
      jobSource: {
        findFirst: jest.fn(async () => ({ id: 'src-gh', sourceType: 'GREENHOUSE', name: 'GREENHOUSE' })),
      },
      job: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (where?.canonicalKey) {
            return stored.find((j) => j.canonicalKey === where.canonicalKey) ?? null;
          }
          if (where?.applicationUrl) {
            return stored.find((j) => j.applicationUrl === where.applicationUrl) ?? null;
          }
          if (where?.companyName?.equals && where?.title?.equals) {
            return (
              stored.find(
                (j) =>
                  j.companyName.toLowerCase() === where.companyName.equals.toLowerCase() &&
                  j.title.toLowerCase() === where.title.equals.toLowerCase(),
              ) ?? null
            );
          }
          return null;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          if (where?.sourceId_externalJobId) {
            return (
              stored.find(
                (j) =>
                  j.sourceId === where.sourceId_externalJobId.sourceId &&
                  j.externalJobId === where.sourceId_externalJobId.externalJobId,
              ) ?? null
            );
          }
          return null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `job-${stored.length + 1}`, ...data, source: { sourceType: 'GREENHOUSE' } };
          stored.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row = stored.find((j) => j.id === where.id)!;
          Object.assign(row, data);
          return row;
        }),
      },
    } as unknown as PrismaService;

    const jobsService = new JobsService(prisma, {} as JobSourcesService);
    const first = await jobsService.saveScrapedJobs([
      {
        externalJobId: 'gh-501',
        companyName: 'Linear',
        title: 'Software Engineering Intern',
        description: 'TypeScript',
        applicationUrl: 'https://boards.greenhouse.io/linear/jobs/501?utm_source=gh',
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
        syncGroup: 'Software Engineering Intern',
      },
    ]);
    expect(first.insertedCount).toBe(1);
    expect(first.duplicateSkippedCount).toBe(0);

    // Re-syncing exact same role with different tracking params skips DB duplicate!
    const second = await jobsService.saveScrapedJobs([
      {
        externalJobId: 'different-ext-id',
        companyName: 'Linear',
        title: 'Software Engineering Intern',
        description: 'TypeScript',
        applicationUrl: 'https://boards.greenhouse.io/linear/jobs/501?ref=remotive',
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
        syncGroup: 'Software Engineering Intern',
      },
    ]);
    expect(second.insertedCount).toBe(0);
    expect(second.duplicateSkippedCount).toBe(1);
    expect(stored).toHaveLength(1);
  });

  it('Recruiter jobs require Admin approval before Recruiter can delete, edit live, or inspect applications, and Admin supports bulk delete by group/date', async () => {
    const dbJobs: Array<Record<string, any>> = [];
    const prisma = {
      user: {
        findUnique: jest.fn(async () => ({
          id: 'rec-1',
          email: 'hr@zestai.in',
          role: 'RECRUITER',
          companyDomain: 'zestai.in',
          companyName: 'ZestAI',
          displayName: 'HR',
        })),
      },
      jobSource: {
        findFirst: jest.fn(async () => ({ id: 'src-manual', sourceType: 'MANUAL', name: 'MANUAL' })),
      },
      job: {
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `job-${dbJobs.length + 1}`, createdAt: new Date(), ...data, _count: { applications: 0 } };
          dbJobs.push(row);
          return row;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          const row = dbJobs.find((j) => j.id === where.id);
          return row ? { ...row, recruiter: { companyDomain: 'zestai.in' } } : null;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row = dbJobs.find((j) => j.id === where.id)!;
          Object.assign(row, data);
          return row;
        }),
        delete: jest.fn(async ({ where }: any) => {
          const idx = dbJobs.findIndex((j) => j.id === where.id);
          if (idx >= 0) dbJobs.splice(idx, 1);
          return { id: where.id };
        }),
        count: jest.fn(async ({ where }: any) =>
          dbJobs.filter((j) => !where?.AND?.some((c: any) => c.syncGroup) || where.AND.some((c: any) => c.syncGroup === j.syncGroup)).length,
        ),
        findMany: jest.fn(async () => dbJobs),
        deleteMany: jest.fn(async ({ where }: any) => {
          const before = dbJobs.length;
          const groupCond = where?.AND?.find((c: any) => c.syncGroup)?.syncGroup;
          for (let i = dbJobs.length - 1; i >= 0; i--) {
            if (!groupCond || dbJobs[i].syncGroup === groupCond) {
              dbJobs.splice(i, 1);
            }
          }
          return { count: before - dbJobs.length };
        }),
      },
      application: {
        findMany: jest.fn(async () => []),
      },
    } as unknown as PrismaService;

    const recruiter = new RecruiterService(prisma);
    const admin = new AdminService(prisma);

    const posted = (await recruiter.postJob('rec-1', {
      title: 'Mobile App Intern',
      description: 'Flutter and Kotlin mobile internship',
      salaryMin: 25000,
      applicationMode: 'OUR_PLATFORM',
    })) as Record<string, any>;

    expect(posted.approvalStatus).toBe('PENDING_APPROVAL');
    expect(posted.isBoardActive).toBe(false);

    // Before Admin approves, recruiter CANNOT delete or inspect applicants!
    await expect(recruiter.deleteJob('rec-1', posted.id)).rejects.toThrow(ForbiddenException);
    await expect(recruiter.getJobApplicants('rec-1', posted.id)).rejects.toThrow(ForbiddenException);

    // Admin approves job on Job Board -> unlocks recruiter actions & publishes live!
    const approved = await admin.approveOrRejectAdminJob('admin-1', posted.id, {
      approvalStatus: 'APPROVED',
      activateBoard: true,
    });
    expect(approved.approvalStatus).toBe('APPROVED');
    expect(approved.isBoardActive).toBe(true);

    const applicantsAfterApproval = await recruiter.getJobApplicants('rec-1', posted.id);
    expect(applicantsAfterApproval.job.id).toBe(posted.id);

    // Bulk delete safety check: rejects empty filter
    await expect(admin.bulkDeleteAdminJobs({})).rejects.toThrow(BadRequestException);

    const dryRun = await admin.bulkDeleteAdminJobs({
      syncGroup: 'Recruiter Direct',
      dateFrom: '2020-01-01',
      dryRun: true,
    });
    expect(dryRun.matchedCount).toBe(1);

    const deletedBulk = await admin.bulkDeleteAdminJobs({
      syncGroup: 'Recruiter Direct',
      dateFrom: '2020-01-01',
      dryRun: false,
    });
    expect(deletedBulk.deletedCount).toBe(1);
    expect(dbJobs).toHaveLength(0);
  });

  it('Admin Career Pages supports URL platform detection, bulk testing, deduplicated add, and batch sync', async () => {
    expect(detectCareerPageMeta('https://boards.greenhouse.io/razorpay/').detectedPlatform).toBe('GREENHOUSE');
    expect(detectCareerPageMeta('https://jobs.ashbyhq.com/linear').boardToken).toBe('linear');
    expect(() => detectCareerPageMeta('https://internshala.com/internships')).toThrow(BadRequestException);

    const savedPages: Array<Record<string, any>> = [];
    const jobSources = new JobSourcesService();
    jest.spyOn(jobSources, 'fetchPublicBoard').mockResolvedValue([
      {
        externalJobId: 'lin-1',
        companyName: 'Linear',
        title: 'Software Engineering Intern',
        description: 'React + TypeScript internship',
        applicationUrl: 'https://jobs.ashbyhq.com/linear/lin-1',
        sourcePlatform: 'ASHBY',
        atsPlatform: 'ASHBY',
        postedAt: new Date().toISOString(),
      },
    ]);

    const storedJobs: Array<Record<string, any>> = [];
    const prisma = {
      jobSource: {
        findFirst: jest.fn(async () => ({ id: 'src-ashby', sourceType: 'ASHBY', name: 'ASHBY' })),
      },
      job: {
        findFirst: jest.fn(async ({ where }: any) =>
          storedJobs.find((j) => (where?.canonicalKey ? j.canonicalKey === where.canonicalKey : j.applicationUrl === where?.applicationUrl)) ?? null,
        ),
        findUnique: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `job-${storedJobs.length + 1}`, ...data, source: { sourceType: 'ASHBY' } };
          storedJobs.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row = storedJobs.find((j) => j.id === where.id)!;
          Object.assign(row, data);
          return row;
        }),
      },
      careerPage: {
        findUnique: jest.fn(async ({ where }: any) =>
          savedPages.find((p) => (where?.id ? p.id === where.id : p.url === where?.url)) ?? null,
        ),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `cp-${savedPages.length + 1}`, totalSyncedCount: 0, ...data };
          savedPages.push(row);
          return row;
        }),
        findMany: jest.fn(async () => savedPages),
        update: jest.fn(async ({ where, data }: any) => {
          const row = savedPages.find((p) => p.id === where.id)!;
          for (const [k, v] of Object.entries(data)) {
            if (v && typeof v === 'object' && 'increment' in (v as Record<string, any>)) {
              row[k] = Number(row[k] ?? 0) + Number((v as any).increment);
            } else {
              row[k] = v;
            }
          }
          return row;
        }),
      },
    } as unknown as PrismaService;

    const jobsService = new JobsService(prisma, jobSources);
    const admin = new AdminService(prisma, undefined, jobsService);

    // Test multiple career URLs before saving
    const preview = await admin.testCareerPagesPreview({
      pages: [
        { url: 'https://jobs.ashbyhq.com/linear' },
        { url: 'https://internshala.com/internships' },
      ],
      categories: ['SWE_INTERN'],
      employmentType: 'INTERNSHIP',
    });
    expect(preview.testedCount).toBe(2);
    expect(preview.reachableCount).toBe(1);
    expect(preview.failedCount).toBe(1);
    expect(preview.results[0].matchedCount).toBe(1);

    // Add bulk (deduplicates same URL & skips Internshala)
    const added = await admin.addCareerPagesBulk({
      pages: [
        { url: 'https://jobs.ashbyhq.com/linear' },
        { url: 'https://jobs.ashbyhq.com/linear/' },
        { url: 'https://internshala.com/internships' },
      ],
    });
    expect(added.addedCount).toBe(1);
    expect(added.skippedCount).toBe(2);

    // Batch sync active saved career pages twice -> zero duplicates on 2nd run
    const sync1 = await admin.syncSavedCareerPagesBatch({ syncAllActive: true });
    expect(sync1.totalInserted).toBe(1);
    expect(sync1.totalDuplicatesSkipped).toBe(0);

    const sync2 = await admin.syncSavedCareerPagesBatch({ syncAllActive: true });
    expect(sync2.totalInserted).toBe(0);
    expect(sync2.totalDuplicatesSkipped).toBe(1);
  });
});
