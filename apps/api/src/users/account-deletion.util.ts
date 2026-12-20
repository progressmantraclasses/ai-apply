import { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { StorageProvider } from '../storage/storage.module';

const logger = new Logger('AccountDeletion');

type DeletionPrismaLike = Pick<PrismaClient, 'user' | 'resume' | 'job'>;

/**
 * Permanently deletes a user account and all cascade-linked data (profiles, resumes,
 * applications, matches, AI keys, outreach logs, sessions) along with stored resume files.
 */
export async function permanentlyDeleteUserAccount(
  prisma: DeletionPrismaLike,
  storage: Pick<StorageProvider, 'delete'> | undefined,
  userId: string,
): Promise<boolean> {
  if (prisma.job?.updateMany) {
    await prisma.job
      .updateMany({
        where: { recruiterUserId: userId, isBoardActive: true },
        data: { isBoardActive: false },
      })
      .catch(() => undefined);
  }

  if (prisma.resume?.findMany && storage) {
    const resumes = await prisma.resume
      .findMany({
        where: { userId },
        select: { storagePath: true },
      })
      .catch(() => [] as Array<{ storagePath: string }>);

    const uniquePaths = Array.from(new Set(resumes.map((r) => r.storagePath).filter(Boolean)));
    for (const filePath of uniquePaths) {
      await storage.delete(filePath).catch((err) => {
        logger.warn(`Failed deleting stored file during account purge: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
  }

  if (typeof prisma.user?.deleteMany === 'function') {
    const deleted = await prisma.user.deleteMany({ where: { id: userId } });
    return (deleted?.count ?? 0) > 0;
  }
  if (typeof prisma.user?.delete === 'function') {
    await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
    return true;
  }
  return false;
}

/**
 * Purges accounts whose 30-day recovery window (`scheduledDeletionAt`) has elapsed.
 */
export async function purgeExpiredScheduledDeletions(
  prisma: DeletionPrismaLike,
  storage: Pick<StorageProvider, 'delete'> | undefined,
  limit = 50,
): Promise<{ purgedCount: number }> {
  if (typeof prisma.user?.findMany !== 'function') return { purgedCount: 0 };
  const expired = await prisma.user
    .findMany({
      where: {
        scheduledDeletionAt: { lte: new Date() },
      },
      select: { id: true },
      take: limit,
    })
    .catch(() => [] as Array<{ id: string }>);

  let purgedCount = 0;
  for (const row of expired) {
    const ok = await permanentlyDeleteUserAccount(prisma, storage, row.id).catch(() => false);
    if (ok) purgedCount += 1;
  }
  return { purgedCount };
}
