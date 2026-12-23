import { type PlanLimits, planLimits } from '@applypilot/config';
import type { PlanCode } from '@applypilot/shared-types';
import type { PrismaService } from '../prisma/prisma.module';
import { summarizeAiKeys } from './ai-keys.util';

export interface UserPlan {
  planCode: PlanCode;
  hasOwnKey: boolean;
  limits: PlanLimits;
}

/** The user's active plan and what it allows right now. Every quota check goes through this. */
export async function loadUserPlan(prisma: PrismaService, userId: string): Promise<UserPlan> {
  const [sub, settings] = await Promise.all([
    prisma.subscription.findFirst({
      where: { userId, status: 'ACTIVE', endsAt: { gt: new Date() } },
      orderBy: { endsAt: 'desc' },
      select: { planCode: true },
    }),
    prisma.userSetting.findUnique({ where: { userId }, select: { preferences: true } }),
  ]);
  const planCode = (sub?.planCode ?? 'FREE') as PlanCode;
  const hasOwnKey = summarizeAiKeys(settings?.preferences).hasAnyCustomKey;
  return { planCode, hasOwnKey, limits: planLimits(planCode, hasOwnKey) };
}

export function startOfUtcDay(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}
