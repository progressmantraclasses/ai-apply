import { BadRequestException, type ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ADMIN_SYNC_ATS_PLATFORMS, isCompanyWorkEmail } from '@applypilot/config';
import { AuthService } from '../src/auth/auth.service';
import { RecruiterGuard } from '../src/auth/recruiter.guard';
import { JobSourcesService } from '../src/job-sources/job-sources.module';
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

  it('AuthService allows multiple company emails on same @company domain and surfaces existing recruiters', async () => {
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

    await expect(
      auth.recruiterAuth({ email: 'random@gmail.com', password: 'Password123!' }),
    ).rejects.toThrow(BadRequestException);

    const first = await auth.recruiterAuth({
      email: 'founder@zestai.in',
      password: 'Password123!',
      companyName: 'ZestAI',
    });
    expect(first.user.role).toBe('RECRUITER');
    expect(first.user.companyDomain).toBe('zestai.in');

    const check = await auth.checkRecruiterDomain('hr@zestai.in');
    expect(check.validCompanyEmail).toBe(true);
    expect(check.existingRecruiters.map((r) => r.email)).toEqual(['founder@zestai.in']);

    // Second recruiter on same domain succeeds cleanly and sees founder@zestai.in
    const second = await auth.recruiterAuth({
      email: 'hr@zestai.in',
      password: 'Password123!',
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
    })) as Record<string, unknown>;

    expect(created.salaryMin).toBe(25000);
    expect(created.applicationMode).toBe('OUR_PLATFORM');
    expect(created.atsPlatform).toBe('RECRUITER_DIRECT');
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
});
