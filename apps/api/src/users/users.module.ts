import { BadRequestException, Body, Controller, Get, Injectable, Module, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { updateSettingsSchema } from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  type DecryptedAiKeys,
  mergeEncryptedAiKeys,
  sanitizeSettingsForClient,
} from '../common/ai-keys.util';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { isSafeProviderBaseUrl } from '../common/security';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.module';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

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
      if (
        existing?.preferences &&
        typeof existing.preferences === 'object' &&
        'aiKeysEnc' in existing.preferences &&
        !('aiKeysEnc' in incomingPrefs)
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
}

@Module({
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
