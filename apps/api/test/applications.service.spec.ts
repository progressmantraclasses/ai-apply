import { ApplicationsService } from '../src/applications/applications.module';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('ApplicationsService', () => {
  it('never marks an application APPLIED merely on staging and records status change events', async () => {
    const events: Array<Record<string, unknown>> = [];
    const tx = {
      application: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'app-1',
          ...data,
        })),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'app-1',
          ...data,
        })),
      },
      applicationAnswer: {
        createManyAndReturn: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) =>
          data.map((row, idx) => ({ id: `ans-${idx + 1}`, ...row })),
        ),
      },
      applicationEvent: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          events.push(data);
          return data;
        }),
      },
    };

    const prisma = {
      job: {
        findUnique: jest.fn(async () => ({
          id: 'job-1',
          applicationUrl: 'https://boards.greenhouse.io/acme/jobs/1',
          source: { sourceType: 'GREENHOUSE' },
        })),
      },
      candidateProfile: {
        findFirst: jest.fn(async () => ({ id: 'prof-1', userId: 'user-1' })),
      },
      application: {
        findFirst: jest.fn(async () => ({
          id: 'app-1',
          userId: 'user-1',
          status: 'SAVED',
          sourcePlatform: 'GREENHOUSE',
        })),
      },
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;

    const service = new ApplicationsService(prisma);

    // Even if someone passes status APPLIED to create(), it stages as SAVED
    const created = (await service.create('user-1', {
      jobId: 'job-1',
      profileId: 'prof-1',
      status: 'APPLIED',
    })) as { status: string };
    expect(created.status).toBe('SAVED');
    expect(events[0].eventType).toBe('APPLICATION_CREATED');

    const updated = (await service.updateStatus('user-1', 'app-1', {
      status: 'APPLIED',
      explicitUserApproval: true,
    })) as { status: string; submittedAt?: Date };
    expect(updated.status).toBe('APPLIED');
    expect(updated.submittedAt).toBeInstanceOf(Date);
    expect(events[1].eventType).toBe('STATUS_CHANGED');

    const savedAnswers = (await service.saveAnswers('user-1', 'app-1', [
      {
        question: 'Why this company?',
        questionType: 'textarea',
        answer: 'Relevant backend systems experience.',
        generatedByAi: true,
        userApproved: true,
      },
      {
        question: 'Notice period?',
        questionType: 'text',
        answer: 'Immediate',
        generatedByAi: false,
        userApproved: true,
      },
    ])) as Array<{ id: string }>;
    expect(savedAnswers).toHaveLength(2);
    expect(tx.applicationAnswer.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(events[2]).toMatchObject({ eventType: 'ANSWERS_SAVED', eventData: { count: 2 } });
  });
});
