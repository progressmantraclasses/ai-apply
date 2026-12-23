import type { ParsedResumeData } from '@applypilot/shared-types';
import { PLAN_LIMITS } from '@applypilot/config';
import { CoverLettersService } from '../src/cover-letters/cover-letters.module';
import { ResumeParserService } from '../src/resumes/resume-parser.service';
import { ResumesService } from '../src/resumes/resumes.module';
import { renderResumePdf } from '../src/resumes/resume-render';

const FREE_DAILY_TAILOR_LIMIT = PLAN_LIMITS.FREE.tailoredResumesPerDay ?? 0;
const FREE_PER_JOB_TAILOR_REGEN_LIMIT = PLAN_LIMITS.FREE.regenerationsPerJob ?? 0;

const data: ParsedResumeData = {
  fullName: 'Asha Verma',
  email: 'asha@example.com',
  phone: '+91 98000 00000',
  skills: ['TypeScript', 'PostgreSQL', 'Docker'],
  educations: [{ institution: 'IIT Delhi', degree: 'BTech' }],
  experiences: [{ company: 'Acme', designation: 'Developer', startDate: '2022', isCurrent: true, description: 'Built billing services in TypeScript\nMoved 14 jobs to Docker' }],
  projects: [],
};

interface Row {
  id: string;
  userId: string;
  kind: string;
  jobId: string | null;
  parentResumeId: string | null;
  createdAt: Date;
  [k: string]: unknown;
}

function setup(opts: { plan?: string; reply?: () => unknown; parseReply?: () => unknown } = {}) {
  let n = 0;
  const rows: Row[] = [
    { id: 'r1', userId: 'u1', kind: 'ORIGINAL', jobId: null, parentResumeId: null, createdAt: new Date(), profileId: null, parsedData: data },
    { id: 'r2', userId: 'u2', kind: 'ORIGINAL', jobId: null, parentResumeId: null, createdAt: new Date(), profileId: null, parsedData: data },
  ];
  const matches = (r: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => (v && typeof v === 'object' && 'gte' in (v as object) ? (r[k] as Date) >= (v as { gte: Date }).gte : v === undefined || r[k] === v));
  const prisma = {
    userSetting: { findUnique: async () => null },
    subscription: { findFirst: async () => (opts.plan ? { planCode: opts.plan } : null) },
    resume: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find((r) => matches(r, where)) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)),
      count: async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)).length,
      create: async ({ data: d }: { data: Record<string, unknown> }) => {
        const row = { id: `n${++n}`, createdAt: new Date(), jobId: null, parentResumeId: null, ...d } as Row;
        rows.push(row);
        return row;
      },
      update: async ({ where, data: d }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(rows.find((r) => r.id === where.id) as Row, d),
      updateMany: async () => ({ count: 0 }),
    },
    job: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ title: 'Developer', companyName: `Co ${where.id}`, description: 'Requirements:\n- TypeScript and PostgreSQL\n- Docker\n- Kafka', approvalStatus: 'APPROVED', recruiterUserId: null, metadata: null }),
    },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  const storage = { save: jest.fn(async (b: Buffer) => ({ storagePath: `s${++n}`, size: b.length })), read: jest.fn(async () => renderResumePdf(data)), delete: jest.fn() };
  const queue = { enqueueResumeParse: jest.fn(async () => undefined) };
  const generateJson = jest.fn(async () => {
    await new Promise((r) => setTimeout(r, 5));
    const reply = opts.reply ? opts.reply() : { entries: [{ id: 'e0', bullets: [{ from: [0], text: 'Built billing services in TypeScript for the product' }, { from: [1], text: 'Moved 14 jobs to Docker' }] }] };
    if (reply instanceof Error) throw reply;
    return { provider: 'fake', model: 'fake-1', data: reply };
  });
  const parse = jest.fn(async () => (opts.parseReply ? opts.parseReply() : { experiences: [{ company: 'Acme', designation: 'Developer', description: 'Built billing services in TypeScript' }] }));
  const ai = {
    getProviderForUser: async () => ({ providerName: 'fake', modelName: 'fake-1', isConfigured: () => true, generateJson }),
    getProfileForUser: async () => null,
    parseResume: parse,
  };
  const service = new ResumesService(prisma as never, storage as never, new ResumeParserService(), queue as never, ai as never);
  const tailored = () => rows.filter((r) => r.kind === 'TAILORED');
  return { service, rows, tailored, generateJson, storage, queue, parse };
}

describe('tailoring limits', () => {
  it('one new job a day on the free plan, then the same 403 as before', async () => {
    const { service, generateJson } = setup();
    for (let i = 0; i < FREE_DAILY_TAILOR_LIMIT; i += 1) await service.tailor('u1', 'r1', `job${i}`);
    const calls = generateJson.mock.calls.length;
    await expect(service.tailor('u1', 'r1', 'another')).rejects.toMatchObject({ response: { code: 'TAILOR_DAILY_LIMIT_REACHED' } });
    expect(generateJson.mock.calls.length).toBe(calls);
  });

  it('counts each regeneration, and the cache does not open a way past the limit', async () => {
    const { service, tailored, generateJson } = setup();
    for (let i = 0; i < 1 + FREE_PER_JOB_TAILOR_REGEN_LIMIT; i += 1) await service.tailor('u1', 'r1', 'job1', { regenerate: true });
    expect(tailored()).toHaveLength(1 + FREE_PER_JOB_TAILOR_REGEN_LIMIT);
    expect(generateJson).toHaveBeenCalledTimes(1 + FREE_PER_JOB_TAILOR_REGEN_LIMIT);
    for (const regenerate of [true, false, undefined]) {
      await expect(service.tailor('u1', 'r1', 'job1', { regenerate })).rejects.toMatchObject({ response: { code: 'TAILOR_JOB_REGEN_LIMIT_REACHED' } });
    }
  });

  it('returns the saved version uncharged when nothing changed, and tailors again after an edit', async () => {
    const { service, tailored, rows, generateJson } = setup();
    const a = await service.tailor('u1', 'r1', 'job1');
    const b = await service.tailor('u1', 'r1', 'job1', { regenerate: false });
    expect(b.resume.id).toBe(a.resume.id);
    expect(b.cached).toBe(true);
    expect(b.quota.jobTailorCount).toBe(1);
    expect(generateJson).toHaveBeenCalledTimes(1);
    rows[0].parsedData = { ...data, skills: [...data.skills, 'Redis'] };
    const c = await service.tailor('u1', 'r1', 'job1', { regenerate: false });
    expect(c.cached).toBe(false);
    expect(tailored()).toHaveLength(2);
    expect(a.missingKeywords).toContain('Kafka');
  });

  it('a double click costs one tailoring; two different jobs at once cannot both pass a limit of one', async () => {
    const one = setup();
    const [x, y] = await Promise.all([one.service.tailor('u1', 'r1', 'job1'), one.service.tailor('u1', 'r1', 'job1')]);
    expect(x.resume.id).toBe(y.resume.id);
    expect(one.tailored()).toHaveLength(1);
    const two = setup();
    const out = await Promise.allSettled(Array.from({ length: FREE_DAILY_TAILOR_LIMIT + 1 }, (_, i) => two.service.tailor('u1', 'r1', `job${i}`)));
    expect(out.filter((r) => r.status === 'fulfilled')).toHaveLength(FREE_DAILY_TAILOR_LIMIT);
  });

  it('is not charged when the model fails, and never shares a cached result between users', async () => {
    const bad = setup({ reply: () => new Error('down') });
    await expect(bad.service.tailor('u1', 'r1', 'job1')).rejects.toMatchObject({ status: 503 });
    expect(bad.tailored()).toHaveLength(0);
    const { service, generateJson } = setup();
    await service.tailor('u1', 'r1', 'job1', { regenerate: false });
    const other = await service.tailor('u2', 'r2', 'job1', { regenerate: false });
    expect(other.cached).toBe(false);
    expect(generateJson).toHaveBeenCalledTimes(2);
    await expect(service.tailor('u2', 'r1', 'job1')).rejects.toMatchObject({ status: 404 });
  });

  it('reuses a finished rewrite when saving failed', async () => {
    const { service, storage, generateJson } = setup();
    storage.save.mockRejectedValueOnce(new Error('disk'));
    await expect(service.tailor('u1', 'r1', 'job1')).rejects.toThrow('disk');
    await service.tailor('u1', 'r1', 'job1');
    expect(generateJson).toHaveBeenCalledTimes(1);
  });
});

describe('upload, suggestions and score', () => {
  const file = () => {
    const buffer = renderResumePdf(data);
    return { originalname: 'cv.pdf', mimetype: 'application/pdf', size: buffer.length, buffer } as Express.Multer.File;
  };

  it('parses the uploaded bytes once, and reads an identical file from the cache', async () => {
    const { service, storage, queue, parse } = setup();
    const a = await service.upload('u1', file(), {});
    expect(a.parseStatus).toBe('COMPLETED');
    expect(storage.read).not.toHaveBeenCalled();
    expect(queue.enqueueResumeParse).not.toHaveBeenCalled();
    const b = await service.upload('u1', file(), {});
    expect(b.parsedData).toEqual(a.parsedData);
    expect(parse).toHaveBeenCalledTimes(1);
    await service.upload('u2', file(), {});
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it('gives the checklist without a model call, and repeats AI suggestions from the cache', async () => {
    const { service, generateJson } = setup({ reply: () => ({ skillsToAdd: ['Kafka'] }) });
    const quick = await service.suggest('u1', 'r1', 'job1', { ai: false });
    expect(quick.checklist.missingSkills).toContain('Kafka');
    expect(generateJson).not.toHaveBeenCalled();
    const a = await service.suggest('u1', 'r1', 'job1');
    const b = await service.suggest('u1', 'r1', 'job1');
    expect(b).toEqual(a);
    expect(a.suggestions?.skillsToAdd).toEqual(['Kafka']);
    expect(generateJson).toHaveBeenCalledTimes(1);
    expect((await service.atsScore('u1', 'r1', 'job1')).keywords.mustHaveMissing).toContain('Kafka');
  });
});

describe('cover letter requests', () => {
  it('shares one run between identical simultaneous requests of the same user only', async () => {
    let calls = 0;
    const ai = { getProfileForUser: async () => ((calls += 1), null) };
    const prisma = { coverLetter: { findMany: async () => [] } };
    const service = new CoverLettersService(prisma as never, ai as never);
    const input = { companyName: 'Acme', jobTitle: 'Dev', variant: 'FULL', angle: 'balanced' } as never;
    const out = await Promise.allSettled([service.generate('u1', input), service.generate('u1', input), service.generate('u2', input)]);
    expect(out.every((o) => o.status === 'rejected')).toBe(true); // no profile yet
    expect(calls).toBe(2);
  });
});
