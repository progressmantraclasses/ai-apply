import { ProfilesService } from '../src/profiles/profiles.module';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('ProfilesService skill syncing (no N+1 tx.skill.upsert)', () => {
  const makePrismaMock = () => {
    const skillRows = new Map<string, { id: string; name: string }>();
    let seq = 1;
    const upsertSpy = jest.fn();

    const transactionSpy = jest.fn(
      async (
        fn: (tx: unknown) => Promise<unknown>,
        _opts?: { maxWait?: number; timeout?: number },
      ): Promise<unknown> => fn(prisma),
    );

    const prisma = {
      skill: {
        upsert: upsertSpy,
        createMany: jest.fn(async ({ data }: { data: Array<{ name: string }> }) => {
          let count = 0;
          for (const row of data) {
            if (!skillRows.has(row.name)) {
              skillRows.set(row.name, { id: `skill-${seq++}`, name: row.name });
              count += 1;
            }
          }
          return { count };
        }),
        findMany: jest.fn(async ({ where }: { where: { name: { in: string[] } } }) =>
          where.name.in.map((n) => skillRows.get(n)).filter(Boolean),
        ),
      },
      candidateProfile: {
        findFirst: jest.fn(async () => ({
          id: 'profile-1',
          userId: 'user-1',
          fullName: 'Test Candidate',
          educations: [],
          experiences: [],
          profileSkills: [],
          projects: [],
          certifications: [],
          achievements: [],
        })),
        updateMany: jest.fn(async () => ({ count: 0 })),
        update: jest.fn(async () => ({ id: 'profile-1' })),
        count: jest.fn(async () => 0),
        create: jest.fn(async () => ({ id: 'profile-1' })),
      },
      profileSkill: {
        deleteMany: jest.fn(async () => ({ count: 0 })),
        createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
      },
      $transaction: transactionSpy,
    };

    return { prisma, upsertSpy, transactionSpy };
  };

  it('bulk-resolves skills outside $transaction on create() and deduplicates names', async () => {
    const { prisma, upsertSpy, transactionSpy } = makePrismaMock();
    const service = new ProfilesService(prisma as unknown as PrismaService);

    const skills = Array.from({ length: 40 }, (_, i) => ({
      name: `Skill-${i}`,
      proficiency: 'Intermediate',
    }));
    skills.push({ name: '  Skill-0  ', proficiency: 'Advanced' });
    skills.push({ name: '   ', proficiency: 'Beginner' });

    await service.create('user-1', { fullName: 'Test Candidate', skills });

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(prisma.skill.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.skill.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transactionSpy.mock.calls[0][1]).toEqual({ maxWait: 10_000, timeout: 20_000 });
    expect(prisma.skill.createMany.mock.invocationCallOrder[0]).toBeLessThan(
      transactionSpy.mock.invocationCallOrder[0],
    );

    const createData = (prisma.candidateProfile.create.mock.calls[0] as unknown[])[0] as {
      data: { profileSkills: { createMany: { data: Array<{ skillId: string; proficiency: string | null }>; skipDuplicates: boolean } } };
    };
    expect(createData.data.profileSkills.createMany.skipDuplicates).toBe(true);
    expect(createData.data.profileSkills.createMany.data).toHaveLength(40);
    expect(createData.data.profileSkills.createMany.data[0].proficiency).toBe('Advanced');
  });

  it('bulk-replaces profileSkills inside $transaction on update() with zero upserts', async () => {
    const { prisma, upsertSpy, transactionSpy } = makePrismaMock();
    const service = new ProfilesService(prisma as unknown as PrismaService);

    await service.update('user-1', 'profile-1', {
      skills: [
        { name: 'TypeScript', proficiency: 'Expert' },
        { name: 'PostgreSQL', proficiency: 'Advanced' },
        { name: ' TypeScript ', yearsOfExperience: 4 },
      ],
    });

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(prisma.skill.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.skill.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.profileSkill.deleteMany).toHaveBeenCalledWith({ where: { profileId: 'profile-1' } });
    expect(prisma.profileSkill.createMany).toHaveBeenCalledTimes(1);
    expect(transactionSpy.mock.calls[0][1]).toEqual({ maxWait: 10_000, timeout: 20_000 });
    expect(prisma.skill.createMany.mock.invocationCallOrder[0]).toBeLessThan(
      transactionSpy.mock.invocationCallOrder[0],
    );

    const createManyArg = (prisma.profileSkill.createMany.mock.calls[0] as unknown[])[0] as {
      data: Array<{ profileId: string; proficiency: string | null; yearsOfExperience: number | null }>;
      skipDuplicates: boolean;
    };
    expect(createManyArg.skipDuplicates).toBe(true);
    expect(createManyArg.data).toHaveLength(2);
    expect(createManyArg.data[0]).toMatchObject({
      profileId: 'profile-1',
      proficiency: 'Expert',
      yearsOfExperience: 4,
    });
  });
});
