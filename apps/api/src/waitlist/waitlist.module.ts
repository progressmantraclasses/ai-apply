import { Body, Controller, Get, Injectable, Module, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.module';

export const joinWaitlistSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  name: z.string().trim().max(120).optional(),
  roleStatus: z.enum(['STUDENT', 'FRESHER', 'PROFESSIONAL', 'RECRUITER']).default('STUDENT'),
  preferredPlan: z
    .enum(['FREE_DAILY', 'STARTER_49', 'PRO_199', 'MAX_299'])
    .default('FREE_DAILY'),
  willingnessToPay: z.enum([
    'FREE_DAILY_ONLY',
    'STUDENT_49_MONTH',
    'STUDENT_129_3M',
    'PRO_199_MONTH',
    'MAX_299_MONTH',
  ]),
  notes: z.string().trim().max(500).optional(),
  source: z.string().trim().max(40).default('landing'),
});

export type JoinWaitlistInput = z.infer<typeof joinWaitlistSchema>;

@Injectable()
export class WaitlistService {
  constructor(private readonly prisma: PrismaService) {}

  async joinWaitlist(input: JoinWaitlistInput) {
    const email = input.email.trim().toLowerCase();
    const cleanName = input.name?.trim() || null;
    const cleanNotes = input.notes?.trim() || null;

    const entry = await this.prisma.waitlistEntry.upsert({
      where: { email },
      update: {
        ...(cleanName ? { name: cleanName } : {}),
        roleStatus: input.roleStatus,
        preferredPlan: input.preferredPlan,
        willingnessToPay: input.willingnessToPay,
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        source: input.source,
      },
      create: {
        email,
        name: cleanName,
        roleStatus: input.roleStatus,
        preferredPlan: input.preferredPlan,
        willingnessToPay: input.willingnessToPay,
        notes: cleanNotes,
        source: input.source,
      },
    });

    const totalCount = await this.prisma.waitlistEntry.count();
    return {
      joined: true,
      entry,
      totalCount,
      message:
        "You're on the waitlist! ApplyPilot is going live in a few days — we'll email you early access first.",
    };
  }

  async getStats() {
    const count = await this.prisma.waitlistEntry.count();
    return { count };
  }

  async listAdmin(limitRaw?: string) {
    const take = Math.min(200, Math.max(10, Number(limitRaw) || 50));
    const [items, total, byPlan, byWillingness] = await Promise.all([
      this.prisma.waitlistEntry.findMany({
        orderBy: { createdAt: 'desc' },
        take,
      }),
      this.prisma.waitlistEntry.count(),
      this.prisma.waitlistEntry.groupBy({
        by: ['preferredPlan'],
        _count: { _all: true },
      }),
      this.prisma.waitlistEntry.groupBy({
        by: ['willingnessToPay'],
        _count: { _all: true },
      }),
    ]);

    return {
      total,
      items,
      breakdown: {
        byPlan: byPlan.map((r) => ({ plan: r.preferredPlan, count: r._count._all })),
        byWillingness: byWillingness.map((r) => ({
          willingness: r.willingnessToPay,
          count: r._count._all,
        })),
      },
    };
  }
}

@ApiTags('waitlist')
@Controller('waitlist')
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistService) {}

  @Post()
  join(@Body(new ZodValidationPipe(joinWaitlistSchema)) body: JoinWaitlistInput) {
    return this.waitlist.joinWaitlist(body);
  }

  @Get('stats')
  stats() {
    return this.waitlist.getStats();
  }

  @Get('admin')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, AdminGuard)
  adminList(@Query('limit') limit?: string) {
    return this.waitlist.listAdmin(limit);
  }
}

@Module({
  controllers: [WaitlistController],
  providers: [WaitlistService],
  exports: [WaitlistService],
})
export class WaitlistModule {}
