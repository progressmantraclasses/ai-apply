import { WaitlistService, joinWaitlistSchema } from '../src/waitlist/waitlist.module';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('WaitlistModule', () => {
  it('validates and upserts waitlist entry with willingness-to-pay survey fields', async () => {
    const store = new Map<string, Record<string, unknown>>();
    const prisma = {
      waitlistEntry: {
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const existing = store.get(where.email);
          const next = existing
            ? { ...existing, ...update, updatedAt: new Date() }
            : { id: 'wl-1', ...create, createdAt: new Date(), updatedAt: new Date() };
          store.set(where.email, next);
          return next;
        }),
        count: jest.fn(async () => store.size),
      },
    } as unknown as PrismaService;

    const service = new WaitlistService(prisma);
    const parsed = joinWaitlistSchema.parse({
      email: 'Student@College.EDU ',
      name: 'Aarav',
      roleStatus: 'STUDENT',
      preferredPlan: 'STARTER_49',
      willingnessToPay: 'STUDENT_49_MONTH',
      source: 'landing',
    });

    const first = await service.joinWaitlist(parsed);
    expect(first.joined).toBe(true);
    expect(first.totalCount).toBe(1);
    expect(first.entry.email).toBe('student@college.edu');
    expect(first.entry.willingnessToPay).toBe('STUDENT_49_MONTH');

    const second = await service.joinWaitlist({
      ...parsed,
      preferredPlan: 'FREE_DAILY',
      willingnessToPay: 'FREE_DAILY_ONLY',
      source: 'login_waitlist',
    });
    expect(second.totalCount).toBe(1);
    expect(second.entry.preferredPlan).toBe('FREE_DAILY');
  });

  it('rejects invalid emails cleanly in joinWaitlistSchema', () => {
    expect(() =>
      joinWaitlistSchema.parse({
        email: 'not-an-email',
        willingnessToPay: 'FREE_DAILY_ONLY',
      }),
    ).toThrow();
  });
});
