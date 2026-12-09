import {
  extractDeadlineFromText,
  JobsService,
  parseDeadlineDate,
} from '../src/jobs/jobs.module';
import type { JobSourcesService } from '../src/job-sources/job-sources.module';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('Extension Job Board Capture & Expiry Lifecycle', () => {
  it('parses Indian & global application deadlines cleanly', () => {
    expect(parseDeadlineDate('2026-12-28')?.toISOString()).toBe('2026-12-28T23:59:59.000Z');
    expect(parseDeadlineDate("15 Dec' 26")?.toISOString()).toBe('2026-12-15T23:59:59.000Z');
    expect(parseDeadlineDate('25/12/2026')?.toISOString()).toBe('2026-12-25T23:59:59.000Z');

    const extracted = extractDeadlineFromText(
      'Backend Engineering Intern. Apply by: 20 Dec 2026 before 11:59 PM IST.',
    );
    expect(extracted?.toISOString()).toBe('2026-12-20T23:59:59.000Z');
  });

  it('stores filled extension jobs while active and rejects already-expired openings from the board', async () => {
    const jobs: Array<Record<string, unknown>> = [];
    const prisma = {
      jobSource: {
        findFirst: jest.fn(async ({ where }: { where: { sourceType: string } }) => ({
          id: `src-${where.sourceType}`,
          sourceType: where.sourceType,
          name: where.sourceType,
        })),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'src-new',
          ...data,
        })),
      },
      job: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
          jobs.find((j) => j.id === where.id) ?? null,
        ),
        findFirst: jest.fn(async ({ where }: { where: { applicationUrl: string } }) =>
          jobs.find((j) => j.applicationUrl === where.applicationUrl) ?? null,
        ),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: `job-${jobs.length + 1}`,
            createdAt: new Date(),
            ...data,
            source: { name: 'MANUAL', sourceType: 'MANUAL' },
          };
          jobs.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = jobs.find((j) => j.id === where.id);
          if (row) {
            for (const [k, v] of Object.entries(data)) {
              if (v && typeof v === 'object' && 'increment' in (v as Record<string, unknown>)) {
                row[k] = Number(row[k] ?? 0) + Number((v as { increment: number }).increment);
              } else {
                row[k] = v;
              }
            }
          }
          return row;
        }),
        deleteMany: jest.fn(async () => ({ count: 1 })),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findMany: jest.fn(async () =>
          jobs.filter(
            (j) =>
              j.isBoardActive === true &&
              (!j.expiresAt || new Date(j.expiresAt as string | Date).getTime() > Date.now()),
          ),
        ),
        count: jest.fn(async () =>
          jobs.filter(
            (j) =>
              j.isBoardActive === true &&
              (!j.expiresAt || new Date(j.expiresAt as string | Date).getTime() > Date.now()),
          ).length,
        ),
        groupBy: jest.fn(async () => [{ atsPlatform: 'INTERNSHALA', _count: { _all: 1 } }]),
      },
    } as unknown as PrismaService;

    const jobsService = new JobsService(prisma, {} as JobSourcesService);
    const futureDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    const pastDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

    const activeJob = (await jobsService.recordExtensionFill({
      url: 'https://internshala.com/internship/detail/backend-123',
      title: 'Backend Node.js Intern',
      companyName: 'FinTech Labs',
      location: 'Bengaluru',
      atsPlatform: 'INTERNSHALA',
      expiresAt: futureDate,
      filledCount: 12,
    })) as Record<string, unknown>;

    expect(activeJob.isBoardActive).toBe(true);
    expect(activeJob.atsPlatform).toBe('INTERNSHALA');
    expect(activeJob.communityFillCount).toBe(1);

    // Second user fills the same URL -> increments communityFillCount
    const refilled = (await jobsService.recordExtensionFill({
      url: 'https://internshala.com/internship/detail/backend-123',
      atsPlatform: 'INTERNSHALA',
      filledCount: 10,
    })) as Record<string, unknown>;
    expect(refilled.communityFillCount).toBe(2);

    // Already expired deadline -> stored with isBoardActive: false
    const expiredJob = (await jobsService.recordExtensionFill({
      url: 'https://boards.greenhouse.io/old/jobs/999',
      title: 'Expired Role',
      companyName: 'Old Corp',
      atsPlatform: 'GREENHOUSE',
      expiresAt: pastDate,
      filledCount: 5,
    })) as Record<string, unknown>;
    expect(expiredJob.isBoardActive).toBe(false);

    // Job board lists ONLY the active non-expired opening
    const board = await jobsService.getBoard({ feed: 'COMMUNITY' });
    expect(board.items).toHaveLength(1);
    expect(board.items[0].title).toBe('Backend Node.js Intern');

    // Prune expired sweep deletes orphaned expired rows & deactivates rest
    const pruned = await jobsService.pruneExpiredJobs(true);
    expect(pruned).toEqual({ deleted: 1, deactivated: 1 });
  });
});
