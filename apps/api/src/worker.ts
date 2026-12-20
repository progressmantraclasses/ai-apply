import { Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from '@applypilot/config';
import { buildRedisOptions } from './common/redis-config';
import { ResumeParserService } from './resumes/resume-parser.service';
import { LocalStorageService } from './storage/storage.module';
import { purgeExpiredScheduledDeletions } from './users/account-deletion.util';

const BATCH = 5_000;

const logger = new Logger('ApplyPilotWorker');
const prisma = new PrismaClient();
const storage = new LocalStorageService();
const parser = new ResumeParserService();

const connection = new IORedis(
  buildRedisOptions({
    maxRetriesPerRequest: null,
  }),
);

async function startWorker() {
  await prisma.$connect();
  logger.log('Worker connected to PostgreSQL and Redis');

  const resumeWorker = new Worker(
    QUEUE_NAMES.RESUME_PARSE,
    async (job) => {
      const { resumeId } = job.data as { resumeId: string };
      const resume = await prisma.resume.findUnique({ where: { id: resumeId } });
      if (!resume) return;

      await prisma.resume.update({
        where: { id: resumeId },
        data: { parseStatus: 'PROCESSING' },
      });

      const buffer = await storage.read(resume.storagePath);
      const parsedText = await parser.extractText(buffer, resume.fileType);
      const parsedData = { ...parser.parseStructuredText(parsedText), parsedBy: 'rules' as const };

      // The API request that uploaded this resume may already have stored a richer AI-verified parse: keep it.
      const latest = await prisma.resume.findUnique({ where: { id: resumeId }, select: { parsedData: true } });
      if ((latest?.parsedData as { parsedBy?: string } | null)?.parsedBy === 'ai') {
        await prisma.resume.update({ where: { id: resumeId }, data: { parsedText, parseStatus: 'COMPLETED' } });
        return;
      }

      await prisma.resume.update({
        where: { id: resumeId },
        data: {
          parsedText,
          parsedData: parsedData as unknown as Prisma.InputJsonValue,
          parseStatus: 'COMPLETED',
        },
      });
    },
    { connection, concurrency: Number(process.env.RESUME_WORKER_CONCURRENCY || 4) },
  );

  const notificationWorker = new Worker(
    QUEUE_NAMES.NOTIFICATIONS,
    async (job) => {
      const data = job.data as {
        userId: string;
        type: string;
        title: string;
        message: string;
        metadata?: Record<string, unknown>;
      };
      await prisma.notification.create({
        data: {
          userId: data.userId,
          type: data.type,
          title: data.title,
          message: data.message,
          metadata: (data.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });
    },
    { connection, concurrency: Number(process.env.NOTIFY_WORKER_CONCURRENCY || 20) },
  );

  resumeWorker.on('failed', (job, err) => {
    logger.error(`Resume parse job ${job?.id} failed: ${err.message}`);
  });
  notificationWorker.on('failed', (job, err) => {
    logger.error(`Notification job ${job?.id} failed: ${err.message}`);
  });

  // Only ONE worker replica runs maintenance per window (Redis SET NX), so scaling workers is safe.
  const withLeaderLock = async (name: string, ttlSeconds: number, fn: () => Promise<void>) => {
    const ok = await connection.set(`lock:worker:${name}`, '1', 'EX', ttlSeconds, 'NX').catch(() => null);
    if (ok !== 'OK') return;
    await fn();
  };

  // Batched DELETE ... LIMIT so retention never holds long locks or bloats WAL in one shot.
  const purge = async (label: string, table: string, where: string) => {
    let total = 0;
    for (;;) {
      const n = await prisma.$executeRawUnsafe(
        `DELETE FROM "${table}" WHERE id IN (SELECT id FROM "${table}" WHERE ${where} LIMIT ${BATCH})`,
      );
      total += n;
      if (n < BATCH) break;
      await new Promise((r) => setTimeout(r, 100)); // breathe: let replication/autovacuum keep up
    }
    if (total > 0) logger.log(`Retention: purged ${total} rows from ${label}`);
  };

  const runRetention = async () => {
    try {
      await purge('refresh_tokens', 'refresh_tokens', `expires_at < now() - interval '1 day' OR revoked_at < now() - interval '7 days'`);
      await purge('password_reset_tokens', 'password_reset_tokens', `expires_at < now() - interval '1 day'`);
      await purge('notifications(read)', 'notifications', `is_read = true AND created_at < now() - interval '60 days'`);
      await purge('notifications(all)', 'notifications', `created_at < now() - interval '180 days'`);
      const retainAiDays = Math.min(Math.max(Math.trunc(Number(process.env.RETAIN_AI_DAYS) || 90), 1), 3650);
      const retainSessionsDays = Math.min(Math.max(Math.trunc(Number(process.env.RETAIN_SESSIONS_DAYS) || 180), 1), 3650);
      await purge('ai_generations', 'ai_generations', `created_at < now() - interval '${retainAiDays} days'`);
      await purge('automation_sessions', 'automation_sessions', `started_at < now() - interval '${retainSessionsDays} days'`);
      const { purgedCount } = await purgeExpiredScheduledDeletions(prisma, storage, 50);
      if (purgedCount > 0) logger.log(`Retention: permanently deleted ${purgedCount} expired scheduled-deletion user account(s)`);
    } catch (err) {
      logger.warn(`Retention error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const sweepExpiredJobs = async () => {
    const now = new Date();
    try {
      const deleted = await prisma.job.deleteMany({
        where: {
          expiresAt: { lte: now },
          applications: { none: {} },
          automationSessions: { none: {} },
        },
      });
      const deactivated = await prisma.job.updateMany({
        where: { isBoardActive: true, expiresAt: { lte: now } },
        data: { isBoardActive: false },
      });
      if ((deleted.count ?? 0) > 0 || (deactivated.count ?? 0) > 0) {
        logger.log(
          `Job Board expiry sweep: removed=${deleted.count ?? 0}, archived=${deactivated.count ?? 0}`,
        );
      }
    } catch (err) {
      logger.warn(`Job Board expiry sweep error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  void withLeaderLock('expiry', 540, sweepExpiredJobs);
  const expiryTimer = setInterval(() => void withLeaderLock('expiry', 540, sweepExpiredJobs), 10 * 60 * 1000);
  setTimeout(() => void withLeaderLock('retention', 6 * 3600 - 60, runRetention), 30_000);
  const retentionTimer = setInterval(
    () => void withLeaderLock('retention', 6 * 3600 - 60, runRetention),
    6 * 60 * 60 * 1000,
  );

  const shutdown = async () => {
    clearInterval(expiryTimer);
    clearInterval(retentionTimer);
    await resumeWorker.close();
    await notificationWorker.close();
    await connection.quit();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startWorker().catch((err) => {
  logger.error('Worker failed to start', err);
  process.exit(1);
});
