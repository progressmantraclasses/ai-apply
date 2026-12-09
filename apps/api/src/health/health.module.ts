import { Controller, Get, Module } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.module';
import { QueueService } from '../queue/queue.module';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
  ) {}

  /** Liveness: no dependencies, used by LB / k8s so a slow DB never makes the pod get killed. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get()
  async check() {
    let db = 'down';
    let redis = 'down';

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      db = 'up';
    } catch {
      db = 'down';
    }

    try {
      const client = this.queueService.getRedisClient();
      const pong = await client.ping();
      if (pong === 'PONG') redis = 'up';
    } catch {
      redis = 'down';
    }

    return {
      status: db === 'up' ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      services: {
        database: db,
        redis,
      },
    };
  }
}

@Module({
  controllers: [HealthController],
})
export class HealthModule {}
