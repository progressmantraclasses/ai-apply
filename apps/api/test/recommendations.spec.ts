import { MatchingService } from '../src/matching/matching.module';
import type { AIService } from '../src/ai/ai.module';
import type { PrismaService } from '../src/prisma/prisma.module';
import type { ProfilesService } from '../src/profiles/profiles.module';

const mkJob = (i: number, over: Record<string, unknown> = {}) => ({
  id: `job-${i}`,
  sourceId: 's',
  source: { id: 's' },
  title: 'Marketing Executive',
  companyName: `Co${i}`,
  description: 'Run campaigns, SEO and social media for our brand. '.repeat(8),
  location: 'Mumbai',
  employmentType: 'Full-time',
  workMode: null,
  jobType: 'FULL_TIME',
  careerLevel: 'FRESHER',
  minExperience: 0,
  maxExperience: null,
  fresherFriendly: true,
  salaryMin: null,
  salaryMax: null,
  postedAt: new Date(Date.now() - i * 3_600_000),
  createdAt: new Date(Date.now() - i * 3_600_000),
  linkStatus: null,
  companyType: null,
  ...over,
});

function setup(jobs: ReturnType<typeof mkJob>[], opts: { applied?: string[]; feedback?: Array<{ jobId: string; signal: string }> } = {}) {
  const aiCalls = jest.fn();
  const created: unknown[] = [];
  const prisma = {
    job: {
      findMany: jest.fn(async (args: { where?: { AND?: unknown[] }; take?: number }) => {
        const asText = JSON.stringify(args.where ?? {});
        // The role-title query contains a "contains" filter; the plain query is the newest-jobs pool.
        return asText.includes('contains') ? jobs.filter((j) => /developer/i.test(j.title)) : jobs.slice(0, args.take);
      }),
    },
    resume: { findFirst: jest.fn(async () => ({ parsedData: { skills: ['React', 'Node.js'] } })) },
    application: { findMany: jest.fn(async () => (opts.applied ?? []).map((jobId) => ({ jobId }))) },
    jobFeedback: { findMany: jest.fn(async () => opts.feedback ?? []) },
    jobMatch: { findMany: jest.fn(async () => []), create: jest.fn((a) => { created.push(a); return a; }), update: jest.fn((a) => a) },
    $transaction: jest.fn(async (ops: unknown[]) => ops),
  } as unknown as PrismaService;
  const profiles = {
    list: jest.fn(async () => [
      {
        id: 'p1', isDefault: true, fullName: 'Riya', location: 'Pune', experienceYears: 0, currentDesignation: null,
        skills: [{ name: 'React' }], preferences: { targetRoles: ['Software Developer'], preferredJobLocations: ['Pune'] },
      },
    ]),
  } as unknown as ProfilesService;
  const ai = { getProviderForUser: aiCalls } as unknown as AIService;
  return { service: new MatchingService(prisma, profiles, ai), aiCalls, created, prisma };
}

describe('recommendations()', () => {
  it('scores the whole pool, not just 30 jobs, and never calls the AI provider', async () => {
    const filler = Array.from({ length: 60 }, (_, i) => mkJob(i));
    const best = mkJob(61, { title: 'Software Developer', companyName: 'Best Co', location: 'Pune', description: 'React and Node.js developer role. Required: React, Node.js. '.repeat(8) });
    const { service, aiCalls } = setup([...filler, best]);
    const out = await service.recommendations('u1');
    expect(out[0].job.id).toBe('job-61');
    expect(out.length).toBeLessThanOrEqual(50);
    expect(aiCalls).not.toHaveBeenCalled();
  });

  it('hides jobs the user already applied to or marked not relevant', async () => {
    const jobs = [mkJob(1, { title: 'Software Developer', location: 'Pune' }), mkJob(2, { title: 'Software Developer', companyName: 'Other', location: 'Pune' })];
    const { service, prisma } = setup(jobs, { applied: ['job-1'] });
    await service.recommendations('u1');
    const call = (prisma.job.findMany as jest.Mock).mock.calls[0][0];
    expect(JSON.stringify(call.where)).toContain('"notIn":["job-1"]');
  });

  it('collapses the same posting listed twice into one result', async () => {
    const a = mkJob(1, { title: 'Software Developer', companyName: 'Acme', location: 'Bangalore' });
    const b = mkJob(2, { title: 'Software  Developer', companyName: 'ACME', location: 'Bengaluru' });
    const { service } = setup([a, b]);
    const out = await service.recommendations('u1');
    expect(out.filter((r) => r.job.companyName.toLowerCase() === 'acme')).toHaveLength(1);
  });

  it('drops jobs that match a dealbreaker', async () => {
    const jobs = [mkJob(1, { title: 'Software Developer', location: 'Pune', description: 'Night shift only. React developer. '.repeat(8) })];
    const { service, prisma } = setup(jobs);
    (prisma as unknown as { job: { findMany: jest.Mock } }).job.findMany.mockResolvedValue(jobs);
    const profiles = (service as unknown as { profilesService: { list: jest.Mock } }).profilesService;
    profiles.list.mockResolvedValue([
      { id: 'p1', isDefault: true, fullName: 'R', location: 'Pune', experienceYears: 0, skills: [{ name: 'React' }], preferences: { targetRoles: ['Software Developer'], search: { excludeKeywords: ['night shift'] } } },
    ]);
    expect(await service.recommendations('u1')).toHaveLength(0);
  });
});
