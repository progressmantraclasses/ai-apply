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

describe('recommendations(): history, caching and storage', () => {
  const dev = (i: number, over: Record<string, unknown> = {}) =>
    mkJob(i, { title: 'Software Developer', location: 'Pune', updatedAt: new Date(1_000), description: 'React and Node.js developer role. '.repeat(8), ...over });

  it('hides the same posting from another source once the user applied to one copy', async () => {
    const { service, prisma } = setup([dev(1, { companyName: 'Acme' }), dev(2, { companyName: 'Other' })]);
    (prisma.application.findMany as unknown as jest.Mock).mockResolvedValue([{ jobId: 'x', job: { companyName: 'ACME', title: 'Software  Developer', location: 'Pune' } }]);
    expect((await service.recommendations('u1')).map((r) => r.job.companyName)).toEqual(['Other']);
  });

  it('asks the database to leave out senior and stale postings for a fresher', async () => {
    const { service, prisma } = setup([dev(1)]);
    await service.recommendations('u1');
    const where = JSON.stringify((prisma.job.findMany as unknown as jest.Mock).mock.calls[0][0].where);
    expect(where).toContain('"careerLevel":{"not":"SENIOR"}');
    expect(where).toContain('"minExperience":{"lte":3}');
    expect(where).toContain('"postedAt":{"gte"');
  });

  it('reads each description once and picks up an edited job', async () => {
    const full = [dev(1), dev(2, { companyName: 'Two' })];
    const { service, prisma } = setup(full);
    const findMany = prisma.job.findMany as unknown as jest.Mock;
    let updatedAt = new Date(1_000);
    let description = full[0].description;
    findMany.mockImplementation(async (args: { select?: { description?: boolean }; where?: { id?: { in: string[] } } }) =>
      args.select?.description
        ? full.filter((j) => args.where!.id!.in.includes(j.id)).map((j) => ({ id: j.id, description }))
        : full.map(({ description: _d, ...j }) => ({ ...j, updatedAt })),
    );
    const reads = () => findMany.mock.calls.filter(([a]) => a.select?.description).length;
    const first = await service.recommendations('u1');
    expect(first[0].job.description).toContain('React');
    await service.recommendations('u2');
    expect(reads()).toBe(1);
    updatedAt = new Date(2_000);
    description = 'Now a Kubernetes role. '.repeat(10);
    expect((await service.recommendations('u1'))[0].match.missingSkills).toContain('Kubernetes');
    expect(reads()).toBe(2);
  });

  it('answers without waiting for scores to be stored', async () => {
    const { service, prisma } = setup([dev(1)]);
    (prisma.jobMatch.findMany as unknown as jest.Mock).mockReturnValue(new Promise(() => undefined));
    expect(await service.recommendations('u1')).toHaveLength(1);
  });

  it('gives each user and each profile change its own version', async () => {
    const { service } = setup([dev(1)]);
    const profiles = (service as unknown as { profilesService: { list: jest.Mock } }).profilesService;
    const a = (await service.rankingContext('u1'))!.version;
    expect((await service.rankingContext('u1'))!.version).toBe(a);
    expect((await service.rankingContext('u2'))!.version).not.toBe(a);
    const [p] = await profiles.list();
    profiles.list.mockResolvedValue([{ ...p, skills: [...p.skills, { name: 'Docker' }] }]);
    expect((await service.rankingContext('u1'))!.version).not.toBe(a);
  });
});

describe('analyzeJobForUser()', () => {
  it('returns the rule-based text at once, then the AI summary while the match is unchanged', async () => {
    const job = mkJob(1, { title: 'Software Developer', location: 'Pune', updatedAt: new Date(1), approvalStatus: 'APPROVED' });
    const { service, prisma, aiCalls } = setup([job]);
    let row: Record<string, unknown> | null = null;
    Object.assign(prisma.job, { findUnique: jest.fn(async () => job) });
    Object.assign(prisma.jobMatch, {
      findMany: jest.fn(async () => (row ? [row] : [])),
      upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => (row = { id: 'm1', ...create })),
      updateMany: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { row = { ...row, ...data }; return { count: 1 }; }),
    });
    let finish: (v: unknown) => void = () => undefined;
    aiCalls.mockResolvedValue({ summarizeMatch: () => new Promise((r) => { finish = r; }) });

    const first = await service.analyzeJobForUser('u1', 'job-1');
    expect(first.explanation).toMatch(/match \(/);
    await new Promise((r) => setImmediate(r));
    finish({ data: { explanation: 'AI says hello' } });
    await new Promise((r) => setImmediate(r));

    const second = await service.analyzeJobForUser('u1', 'job-1');
    expect(second.explanation).toBe('AI says hello');
    expect(second.matchScore).toBe(first.matchScore);
    expect(aiCalls).toHaveBeenCalledTimes(1);
  });
});
