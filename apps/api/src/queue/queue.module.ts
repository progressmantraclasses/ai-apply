import { Global, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUE_NAMES } from '@applypilot/config';

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private readonly connection: IORedis;
  private readonly queues = new Map<string, Queue>();

  constructor() {
    this.connection = new IORedis({
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT || 6379),
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
    this.connection.on('error', (err) => {
      this.logger.warn(`Redis connection notice: ${err.message}`);
    });
  }

  getRedisClient(): IORedis {
    return this.connection;
  }

  getQueue(name: string): Queue {
    const existing = this.queues.get(name);
    if (existing) return existing;
    const queue = new Queue(name, { connection: this.connection });
    this.queues.set(name, queue);
    return queue;
  }

  async enqueue(queueName: string, jobName: string, payload: Record<string, unknown>): Promise<void> {
    try {
      const queue = this.getQueue(queueName);
      await queue.add(jobName, payload, {
        removeOnComplete: 50,
        removeOnFail: 50,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to enqueue ${jobName} on ${queueName}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async enqueueResumeParse(resumeId: string, userId: string): Promise<void> {
    await this.enqueue(QUEUE_NAMES.RESUME_PARSE, 'parse-resume', { resumeId, userId });
  }

  async onModuleDestroy(): Promise<void> {
    for (const q of this.queues.values()) {
      await q.close().catch(() => undefined);
    }
    await this.connection.quit().catch(() => undefined);
  }
}

@Global()
@Module({
  providers: [QueueService],
  exports: [QueueService],
})
export class QueueModule {}
