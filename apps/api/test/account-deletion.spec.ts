import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../src/users/users.module';
import {
  permanentlyDeleteUserAccount,
  purgeExpiredScheduledDeletions,
} from '../src/users/account-deletion.util';
import type { PrismaService } from '../src/prisma/prisma.module';
import type { LocalStorageService } from '../src/storage/storage.module';

describe('Account deletion (30-day recovery + permanent purge)', () => {
  const makeMocks = (userOverrides: Record<string, unknown> = {}) => {
    let userState: Record<string, unknown> | null = {
      id: 'u-1',
      email: 'candidate@example.com',
      role: 'USER',
      isActive: true,
      deletionRequestedAt: null,
      scheduledDeletionAt: null,
      ...userOverrides,
    };

    const deletedFiles: string[] = [];
    let revokedTokens = 0;

    const prisma: Record<string, unknown> = {
      user: {
        findUnique: jest.fn(async () => userState),
        findMany: jest.fn(async () =>
          userState && userState.scheduledDeletionAt && (userState.scheduledDeletionAt as Date) <= new Date()
            ? [{ id: userState.id }]
            : [],
        ),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          if (userState) userState = { ...userState, ...data };
          return userState;
        }),
        deleteMany: jest.fn(async ({ where }: { where: { id: string } }) => {
          if (userState?.id === where.id) {
            userState = null;
            return { count: 1 };
          }
          return { count: 0 };
        }),
      },
      refreshToken: {
        updateMany: jest.fn(async () => {
          revokedTokens += 1;
          return { count: 2 };
        }),
      },
      subscription: {
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
      job: {
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
      resume: {
        findMany: jest.fn(async () => [
          { storagePath: 'imagekit:file-1:/applyjobs/r1.pdf' },
          { storagePath: 'imagekit:file-1:/applyjobs/r1.pdf' },
          { storagePath: 'imagekit:file-2:/applyjobs/r2.pdf' },
        ]),
      },
      $transaction: jest.fn(
        async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(prisma),
      ),
    };

    const storage = {
      delete: jest.fn(async (path: string) => {
        deletedFiles.push(path);
      }),
    };

    return {
      prisma: prisma as unknown as PrismaService,
      storage: storage as unknown as LocalStorageService,
      getUser: () => userState,
      deletedFiles,
      getRevokedCount: () => revokedTokens,
    };
  };

  it('schedules deletion 30 days ahead and revokes active refresh sessions', async () => {
    const { prisma, storage, getUser, getRevokedCount } = makeMocks();
    const service = new UsersService(prisma, storage);

    const before = Date.now();
    const res = await service.requestAccountDeletion('u-1', { confirm: 'DELETE' });

    expect(res.scheduled).toBe(true);
    expect(res.graceDays).toBe(30);
    expect(getRevokedCount()).toBe(1);
    const schedMs = new Date(res.scheduledDeletionAt).getTime();
    expect(schedMs - before).toBeGreaterThanOrEqual(29 * 86_400_000);
    expect(schedMs - before).toBeLessThanOrEqual(31 * 86_400_000);
    expect(getUser()?.scheduledDeletionAt).toBeInstanceOf(Date);
  });

  it('blocks ADMIN self-deletion via user settings', async () => {
    const { prisma, storage } = makeMocks({ role: 'ADMIN' });
    const service = new UsersService(prisma, storage);
    await expect(service.requestAccountDeletion('u-1', { confirm: 'DELETE' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('allows full recovery within the 30-day window and clears deletion timestamps', async () => {
    const future = new Date(Date.now() + 10 * 86_400_000);
    const { prisma, storage, getUser } = makeMocks({
      deletionRequestedAt: new Date(),
      scheduledDeletionAt: future,
    });
    const service = new UsersService(prisma, storage);

    const res = await service.recoverAccount('u-1');
    expect(res.recovered).toBe(true);
    expect(getUser()?.deletionRequestedAt).toBeNull();
    expect(getUser()?.scheduledDeletionAt).toBeNull();
  });

  it('permanently purges account & deduplicated resume files once 30 days elapse', async () => {
    const past = new Date(Date.now() - 60_000);
    const { prisma, storage, getUser, deletedFiles } = makeMocks({
      deletionRequestedAt: new Date(Date.now() - 31 * 86_400_000),
      scheduledDeletionAt: past,
    });
    const service = new UsersService(prisma, storage);

    await expect(service.recoverAccount('u-1')).rejects.toThrow(UnauthorizedException);
    expect(getUser()).toBeNull();
    expect(deletedFiles).toEqual([
      'imagekit:file-1:/applyjobs/r1.pdf',
      'imagekit:file-2:/applyjobs/r2.pdf',
    ]);
  });

  it('purgeExpiredScheduledDeletions deletes overdue accounts in batch', async () => {
    const past = new Date(Date.now() - 5_000);
    const { prisma, storage, getUser, deletedFiles } = makeMocks({
      scheduledDeletionAt: past,
    });
    const res = await purgeExpiredScheduledDeletions(prisma as never, storage);
    expect(res.purgedCount).toBe(1);
    expect(getUser()).toBeNull();
    expect(deletedFiles).toHaveLength(2);

    const deletedAgain = await permanentlyDeleteUserAccount(prisma as never, storage, 'u-1');
    expect(deletedAgain).toBe(false);
  });
});
