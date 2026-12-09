import { Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from '@applypilot/config';
import { ResumeParserService } from './resumes/resume-parser.service';
import { LocalStorageService } from './storage/storage.module';

const logger = new Logger('ApplyPilotWorker');
const prisma = new PrismaClient();
const storage = new LocalStorageService();
const parser = new ResumeParserService();

const connection = new IORedis({
  host: process.env.REDIS_HOST || 'localhost',
  port: Number(process.env.REDIS_PORT || 6379),
  maxRetriesPerRequest: null,
});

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
      const parsedData = parser.parseStructuredText(parsedText);

      await prisma.resume.update({
        where: { id: resumeId },
        data: {
          parsedText,
          parsedData: parsedData as unknown as Prisma.InputJsonValue,
          parseStatus: 'COMPLETED',
        },
      });
    },
    { connection },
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
    { connection },
  );

  resumeWorker.on('failed', (job, err) => {
    logger.error(`Resume parse job ${job?.id} failed: ${err.message}`);
  });
  notificationWorker.on('failed', (job, err) => {
    logger.error(`Notification job ${job?.id} failed: ${err.message}`);
  });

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

  void sweepExpiredJobs();
  const expiryTimer = setInterval(() => void sweepExpiredJobs(), 10 * 60 * 1000);

  const shutdown = async () => {
    clearInterval(expiryTimer);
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
