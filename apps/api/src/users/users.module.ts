import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  Optional,
  Patch,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { ACCOUNT_DELETION_GRACE_DAYS } from '@applypilot/config';
import { requestAccountDeletionSchema, updateSettingsSchema } from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtStrategy } from '../auth/jwt.strategy';
import {
  type DecryptedAiKeys,
  mergeEncryptedAiKeys,
  sanitizeSettingsForClient,
} from '../common/ai-keys.util';
import { CacheService } from '../common/cache.module';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { isSafeProviderBaseUrl } from '../common/security';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { MailerService } from '../mailer/mailer.module';
import { PrismaService } from '../prisma/prisma.module';
import { LocalStorageService } from '../storage/storage.module';
import {
  permanentlyDeleteUserAccount,
  purgeExpiredScheduledDeletions,
} from './account-deletion.util';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly storage?: LocalStorageService,
    @Optional() private readonly mailerService?: MailerService,
    @Optional() private readonly cache?: CacheService,
    @Optional() private readonly jwtStrategy?: JwtStrategy,
  ) {}

  async getSettings(userId: string) {
    const record = await this.prisma.userSetting.upsert({
      where: { userId },
      update: {},
      create: {
        userId,
        automationMode: 'APPROVAL',
        aiProvider: process.env.AI_PROVIDER || 'auto',
      },
    });
    return sanitizeSettingsForClient(record);
  }

  async updateSettings(
    userId: string,
    dto: {
      automationMode?: 'AUTOFILL' | 'APPROVAL' | 'RESTRICTED_AUTOMATION';
      aiProvider?: 'auto' | 'mock' | 'gemini' | 'groq' | 'nvidia' | 'openai';
      preferences?: Record<string, unknown>;
      aiKeys?: {
        geminiApiKey?: string | null;
        geminiModel?: string | null;
        groqApiKey?: string | null;
        groqModel?: string | null;
        nvidiaApiKey?: string | null;
        nvidiaModel?: string | null;
        openaiApiKey?: string | null;
        openaiModel?: string | null;
        openaiBaseUrl?: string | null;
        usePersonalKeysOnly?: boolean;
      };
    },
  ) {
    const existing = await this.prisma.userSetting.findUnique({ where: { userId } });

    let nextPreferences: Record<string, unknown> | undefined;
    const incomingPrefs = dto.preferences
      ? { ...dto.preferences }
      : existing?.preferences && typeof existing.preferences === 'object' && !Array.isArray(existing.preferences)
        ? { ...(existing.preferences as Record<string, unknown>) }
        : undefined;

    if (incomingPrefs) {
      delete incomingPrefs.aiKeySummary;
      // Never accept client-supplied encrypted key blobs (mass assignment guard).
      delete incomingPrefs.aiKeysEnc;
      if (
        existing?.preferences &&
        typeof existing.preferences === 'object' &&
        'aiKeysEnc' in existing.preferences
      ) {
        incomingPrefs.aiKeysEnc = (existing.preferences as { aiKeysEnc?: unknown }).aiKeysEnc;
      }
      nextPreferences = incomingPrefs;
    }

    if (dto.aiKeys) {
      const customBase = dto.aiKeys.openaiBaseUrl?.trim();
      if (customBase && !isSafeProviderBaseUrl(customBase)) {
        throw new BadRequestException('Custom API base URL must be a public https:// address.');
      }
      const normalizedKeys: Partial<DecryptedAiKeys> = {};
      for (const [k, v] of Object.entries(dto.aiKeys)) {
        if (v === null) {
          (normalizedKeys as Record<string, unknown>)[k] = '';
        } else if (v !== undefined) {
          (normalizedKeys as Record<string, unknown>)[k] = v;
        }
      }
      nextPreferences = mergeEncryptedAiKeys(nextPreferences ?? existing?.preferences, normalizedKeys);
    }

    const updated = await this.prisma.userSetting.upsert({
      where: { userId },
      update: {
        ...(dto.automationMode ? { automationMode: dto.automationMode } : {}),
        ...(dto.aiProvider ? { aiProvider: dto.aiProvider } : {}),
        ...(nextPreferences !== undefined
          ? { preferences: nextPreferences as Prisma.InputJsonValue }
          : {}),
      },
      create: {
        userId,
        automationMode: dto.automationMode ?? 'APPROVAL',
        aiProvider: dto.aiProvider ?? (process.env.AI_PROVIDER || 'auto'),
        preferences: nextPreferences as Prisma.InputJsonValue | undefined,
      },
    });
    return sanitizeSettingsForClient(updated);
  }

  /**
   * Marks an account for deletion after a 30-day recovery window.
   * Immediately revokes active refresh sessions; signing back in within 30 days
   * lets the user restore everything before permanent deletion.
   */
  async requestAccountDeletion(userId: string, input: { confirm: 'DELETE'; reason?: string }) {
    if (input.confirm !== 'DELETE') {
      throw new BadRequestException('Type DELETE to confirm account deletion.');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, role: true, isActive: true, scheduledDeletionAt: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account not found or inactive.');
    }
    if (user.role === 'ADMIN') {
      throw new ForbiddenException('Administrator accounts cannot be self-deleted from settings.');
    }

    const now = new Date();
    const scheduledDeletionAt =
      user.scheduledDeletionAt && user.scheduledDeletionAt > now
        ? user.scheduledDeletionAt
        : new Date(now.getTime() + ACCOUNT_DELETION_GRACE_DAYS * 86_400_000);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          deletionRequestedAt: now,
          scheduledDeletionAt,
        },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.subscription.updateMany({
        where: { userId, status: 'ACTIVE', autoRenew: true },
        data: { autoRenew: false },
      });
    });

    this.jwtStrategy?.invalidate(userId, true);

    const formattedDate = scheduledDeletionAt.toISOString().slice(0, 10);
    if (this.mailerService?.getStatus().configured) {
      const webUrl = (process.env.NEXT_PUBLIC_WEB_URL || 'https://jobspirit.shivamtiwari.me').replace(/\/+$/, '');
      void this.mailerService
        .sendMail({
          to: user.email,
          subject: `JobSpirit account scheduled for deletion on ${formattedDate}`,
          text: [
            'Your JobSpirit account deletion request has been recorded.',
            '',
            `Scheduled permanent deletion date: ${formattedDate} (${ACCOUNT_DELETION_GRACE_DAYS}-day recovery window).`,
            '',
            `Changed your mind? Sign back in at ${webUrl}/login before ${formattedDate} to cancel deletion and recover your profile, resumes, applications, and settings.`,
            'If no action is taken within 30 days, your account and all stored files will be permanently erased.',
          ].join('\n'),
        })
        .catch(() => undefined);
    }

    if (this.cache) {
      void this.cache
        .acquire('purge-expired-accounts', 3600)
        .then((won) => (won ? purgeExpiredScheduledDeletions(this.prisma, this.storage, 25) : undefined))
        .catch(() => undefined);
    }

    return {
      scheduled: true,
      graceDays: ACCOUNT_DELETION_GRACE_DAYS,
      deletionRequestedAt: now.toISOString(),
      scheduledDeletionAt: scheduledDeletionAt.toISOString(),
    };
  }

  /** Cancels pending deletion if the 30-day recovery window has not expired yet. */
  async recoverAccount(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true, scheduledDeletionAt: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account not found or inactive.');
    }
    if (user.scheduledDeletionAt && user.scheduledDeletionAt <= new Date()) {
      await permanentlyDeleteUserAccount(this.prisma, this.storage, user.id);
      throw new UnauthorizedException(
        'The 30-day recovery period has expired and this account has been permanently deleted.',
      );
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        deletionRequestedAt: null,
        scheduledDeletionAt: null,
      },
    });

    return {
      recovered: true,
      deletionRequestedAt: null,
      scheduledDeletionAt: null,
    };
  }
}

@ApiTags('Settings')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('settings')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  getSettings(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.getSettings(user.userId);
  }

  @Patch()
  updateSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateSettingsSchema))
    body: {
      automationMode?: 'AUTOFILL' | 'APPROVAL' | 'RESTRICTED_AUTOMATION';
      aiProvider?: 'auto' | 'mock' | 'gemini' | 'groq' | 'nvidia' | 'openai';
      preferences?: Record<string, unknown>;
      aiKeys?: {
        geminiApiKey?: string | null;
        geminiModel?: string | null;
        groqApiKey?: string | null;
        groqModel?: string | null;
        nvidiaApiKey?: string | null;
        nvidiaModel?: string | null;
        openaiApiKey?: string | null;
        openaiModel?: string | null;
        openaiBaseUrl?: string | null;
        usePersonalKeysOnly?: boolean;
      };
    },
  ) {
    return this.usersService.updateSettings(user.userId, body);
  }

  @Post('account/delete')
  requestAccountDeletion(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(requestAccountDeletionSchema))
    body: { confirm: 'DELETE'; reason?: string },
  ) {
    return this.usersService.requestAccountDeletion(user.userId, body);
  }

  @Post('account/recover')
  recoverAccount(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.recoverAccount(user.userId);
  }
}

@Module({
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
