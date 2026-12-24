import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import type { UserRole, UserSummary } from '@applypilot/shared-types';
import { extractEmailDomain, isCompanyWorkEmail } from '@applypilot/config';
import { sanitizeSettingsForClient } from '../common/ai-keys.util';
import { CacheService } from '../common/cache.module';
import { MailerService, type MailDeliveryDriver } from '../mailer/mailer.module';
import { PrismaService } from '../prisma/prisma.module';
import { jwtAccessSecret } from '../common/security';
import { QueueService } from '../queue/queue.module';
import { LocalStorageService } from '../storage/storage.module';
import {
  permanentlyDeleteUserAccount,
  purgeExpiredScheduledDeletions,
} from '../users/account-deletion.util';
import { JwtStrategy } from './jwt.strategy';

interface OtpMemoryRecord {
  codeHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly otpMemoryFallback = new Map<string, OtpMemoryRecord>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    @Optional() private readonly queueService?: QueueService,
    @Optional() private readonly mailerService?: MailerService,
    @Optional() private readonly storage?: LocalStorageService,
    @Optional() private readonly cache?: CacheService,
    @Optional() private readonly jwtStrategy?: JwtStrategy,
  ) {}

  private isDeletionExpired(user?: { scheduledDeletionAt?: Date | null } | null): boolean {
    return Boolean(user?.scheduledDeletionAt && user.scheduledDeletionAt <= new Date());
  }

  private async purgeIfExpired(user?: { id: string; scheduledDeletionAt?: Date | null } | null): Promise<boolean> {
    if (!user || !this.isDeletionExpired(user)) return false;
    await permanentlyDeleteUserAccount(this.prisma, this.storage, user.id);
    return true;
  }

  private triggerOpportunisticPurge(): void {
    if (!this.cache) return;
    void this.cache
      .acquire('purge-expired-accounts', 3600)
      .then((won) => (won ? purgeExpiredScheduledDeletions(this.prisma, this.storage, 25) : undefined))
      .catch(() => undefined);
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async issueTokens(userId: string, email: string, role: UserRole = 'USER') {
    const accessToken = await this.jwtService.signAsync(
      { sub: userId, email, role },
      {
        secret: jwtAccessSecret(),
        expiresIn: process.env.JWT_ACCESS_TTL || '15m',
      },
    );

    const rawRefreshToken = randomBytes(48).toString('hex');
    const tokenHash = this.hashToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
      },
    });

    return { accessToken, refreshToken: rawRefreshToken };
  }

  private async getActivePlanForUser(userId: string) {
    if (!this.prisma.subscription) {
      return { activePlanCode: 'FREE' as const, subscriptionEndsAt: null };
    }
    const now = new Date();
    const sub = await this.prisma.subscription.findFirst({
      where: { userId, status: 'ACTIVE', endsAt: { gt: now } },
      orderBy: { endsAt: 'desc' },
    });
    return {
      activePlanCode: sub?.planCode ?? 'FREE',
      subscriptionEndsAt: sub?.endsAt?.toISOString() ?? null,
    };
  }

  private formatUserSummary(
    user: {
      id: string;
      email: string;
      role?: UserRole;
      authProvider?: 'LOCAL' | 'GOOGLE';
      displayName?: string | null;
      avatarUrl?: string | null;
      companyDomain?: string | null;
      companyName?: string | null;
      deletionRequestedAt?: Date | null;
      scheduledDeletionAt?: Date | null;
      isActive: boolean;
      createdAt: Date;
    },
    plan?: { activePlanCode: UserSummary['activePlanCode']; subscriptionEndsAt: string | null },
  ): UserSummary {
    return {
      id: user.id,
      email: user.email,
      role: user.role ?? 'USER',
      authProvider: user.authProvider ?? 'LOCAL',
      displayName: user.displayName ?? null,
      avatarUrl: user.avatarUrl ?? null,
      companyDomain: user.companyDomain ?? null,
      companyName: user.companyName ?? null,
      activePlanCode: plan?.activePlanCode ?? 'FREE',
      subscriptionEndsAt: plan?.subscriptionEndsAt ?? null,
      deletionRequestedAt: user.deletionRequestedAt?.toISOString() ?? null,
      scheduledDeletionAt: user.scheduledDeletionAt?.toISOString() ?? null,
      isActive: user.isActive,
      createdAt: user.createdAt.toISOString(),
    };
  }

  async register(input: { email: string; password: string; fullName?: string }) {
    const email = input.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing && !(await this.purgeIfExpired(existing))) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(input.password, 12);

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          passwordHash,
          role: 'USER',
          authProvider: 'LOCAL',
          displayName: input.fullName?.trim() || null,
          lastLoginAt: new Date(),
          settings: {
            create: {
              automationMode: 'APPROVAL',
              aiProvider: process.env.AI_PROVIDER || 'auto',
            },
          },
          profiles: input.fullName
            ? {
                create: {
                  fullName: input.fullName,
                  email,
                  isDefault: true,
                },
              }
            : undefined,
        },
        include: { settings: true },
      });
      return created;
    });

    const tokens = await this.issueTokens(user.id, user.email, user.role);

    return {
      ...tokens,
      user: this.formatUserSummary(user),
      settings: sanitizeSettingsForClient(user.settings),
      isNewUser: true,
    };
  }

  async login(input: { email: string; password: string }) {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { settings: true },
    });

    if (await this.purgeIfExpired(user)) {
      throw new UnauthorizedException(
        'This account was permanently deleted after the 30-day recovery window.',
      );
    }

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid email or password');
    }
    this.triggerOpportunisticPurge();

    if (!user.passwordHash) {
      throw new UnauthorizedException(
        'This account uses Google Sign-In. Please click Continue with Google.',
      );
    }

    const valid = await bcrypt.compare(input.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const plan = await this.getActivePlanForUser(user.id);
    const tokens = await this.issueTokens(user.id, user.email, user.role);
    return {
      ...tokens,
      user: this.formatUserSummary(user, plan),
      settings: sanitizeSettingsForClient(user.settings),
      isNewUser: false,
    };
  }

  async adminLogin(input: { email: string; password: string }) {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { settings: true },
    });

    if (!user || !user.isActive || !user.passwordHash) {
      throw new UnauthorizedException('Invalid admin email or password');
    }

    const valid = await bcrypt.compare(input.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid admin email or password');
    }

    if (user.role !== 'ADMIN') {
      throw new ForbiddenException('Administrator role required for this console');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const plan = await this.getActivePlanForUser(user.id);
    const tokens = await this.issueTokens(user.id, user.email, 'ADMIN');
    return {
      ...tokens,
      user: this.formatUserSummary(user, plan),
      settings: sanitizeSettingsForClient(user.settings),
    };
  }

  getGoogleConfig() {
    const clientId = (process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '').trim();
    return {
      enabled: Boolean(clientId),
      clientId: clientId || null,
    };
  }

  async verifyGoogleCredential(input: {
    credential?: string;
    code?: string;
    redirectUri?: string;
  }): Promise<{ sub: string; email: string; name?: string; picture?: string }> {
    const clientId = (process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();

    let idToken = input.credential?.trim();
    if (!idToken && input.code) {
      if (!clientId || !clientSecret) {
        throw new BadRequestException('Google OAuth client credentials are not configured on the server.');
      }
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: input.code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: input.redirectUri || process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000',
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!tokenRes.ok) {
        throw new UnauthorizedException('Failed to exchange Google authorization code');
      }
      const tokenData = (await tokenRes.json()) as { id_token?: string };
      idToken = tokenData.id_token;
    }

    if (!idToken) {
      throw new BadRequestException('Google credential token or code is required');
    }

    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      { signal: AbortSignal.timeout(12000) },
    );
    if (!infoRes.ok) {
      throw new UnauthorizedException('Invalid or expired Google Sign-In token');
    }
    const info = (await infoRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      aud?: string;
      name?: string;
      picture?: string;
    };

    if (!clientId || !info.aud || info.aud !== clientId) {
      throw new UnauthorizedException('Google token audience mismatch');
    }
    const verified = info.email_verified === true || info.email_verified === 'true';
    if (!verified || !info.email || !info.sub) {
      throw new UnauthorizedException('Verified Google email account is required');
    }

    return {
      sub: info.sub,
      email: info.email.trim().toLowerCase(),
      name: info.name?.trim(),
      picture: info.picture?.trim(),
    };
  }

  async googleSignIn(input: { credential?: string; code?: string; redirectUri?: string }) {
    const profile = await this.verifyGoogleCredential(input);

    const existing =
      (await this.prisma.user.findUnique({
        where: { googleId: profile.sub },
        include: { settings: true },
      })) ||
      (await this.prisma.user.findUnique({
        where: { email: profile.email },
        include: { settings: true },
      }));

    if (existing && !(await this.purgeIfExpired(existing))) {
      if (existing.role === 'ADMIN') {
        throw new ForbiddenException(
          'Admin accounts cannot use Google Sign-In. Please sign in on the Admin Console using password.',
        );
      }
      if (!existing.isActive) {
        throw new UnauthorizedException('This account has been suspended by an administrator.');
      }

      const updated = await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          googleId: existing.googleId || profile.sub,
          displayName: existing.displayName || profile.name || null,
          avatarUrl: profile.picture || existing.avatarUrl || null,
          lastLoginAt: new Date(),
        },
        include: { settings: true },
      });

      const plan = await this.getActivePlanForUser(updated.id);
      const tokens = await this.issueTokens(updated.id, updated.email, updated.role);
      return {
        ...tokens,
        user: this.formatUserSummary(updated, plan),
        settings: sanitizeSettingsForClient(updated.settings),
        isNewUser: false,
      };
    }

    const displayName = profile.name || profile.email.split('@')[0];
    const created = await this.prisma.$transaction(async (tx) => {
      return tx.user.create({
        data: {
          email: profile.email,
          passwordHash: null,
          role: 'USER',
          authProvider: 'GOOGLE',
          googleId: profile.sub,
          displayName,
          avatarUrl: profile.picture || null,
          lastLoginAt: new Date(),
          settings: {
            create: {
              automationMode: 'APPROVAL',
              aiProvider: process.env.AI_PROVIDER || 'auto',
            },
          },
          profiles: {
            create: {
              fullName: displayName,
              email: profile.email,
              isDefault: true,
            },
          },
        },
        include: { settings: true },
      });
    });

    const tokens = await this.issueTokens(created.id, created.email, created.role);
    return {
      ...tokens,
      user: this.formatUserSummary(created),
      settings: sanitizeSettingsForClient(created.settings),
      isNewUser: true,
    };
  }

  async refresh(refreshToken: string) {
    const tokenHash = this.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { include: { settings: true } } },
    });

    if (!stored || stored.expiresAt < new Date() || !stored.user.isActive) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (stored.revokedAt) {
      // Refresh-token reuse detected: revoke every active session for this user.
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.jwtStrategy?.invalidate(stored.userId, true);
      throw new UnauthorizedException('Refresh token reuse detected. Please sign in again.');
    }
    if (await this.purgeIfExpired(stored.user)) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const rotated = await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (rotated.count !== 1) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.jwtStrategy?.invalidate(stored.userId, true);
      throw new UnauthorizedException('Refresh token reuse detected. Please sign in again.');
    }

    const plan = await this.getActivePlanForUser(stored.user.id);
    const tokens = await this.issueTokens(stored.user.id, stored.user.email, stored.user.role);
    return {
      ...tokens,
      user: this.formatUserSummary(stored.user, plan),
      settings: sanitizeSettingsForClient(stored.user.settings),
    };
  }

  async logout(userId: string, refreshToken?: string) {
    if (refreshToken) {
      const tokenHash = this.hashToken(refreshToken);
      await this.prisma.refreshToken.updateMany({
        where: { userId, tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    } else {
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.jwtStrategy?.invalidate(userId, true);
    }
    return { success: true };
  }

  async forgotPassword(emailInput: string) {
    const email = emailInput.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      return {
        message: 'If an account exists for that email, a password reset link has been generated.',
      };
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    if (this.mailerService) {
      await this.mailerService.sendPasswordResetEmail({ to: email, resetToken: rawToken }).catch((err) => {
        this.logger.warn(`Password reset email failed for ${email}: ${err instanceof Error ? err.message : String(err)}`);
      });
    } else if (process.env.NODE_ENV !== 'production') {
      this.logger.log(`[DEV ONLY] Password reset token generated for ${email}: ${rawToken}`);
    }

    return {
      message: 'If an account exists for that email, a password reset link has been generated.',
      ...(process.env.NODE_ENV === 'test' ? { resetToken: rawToken } : {}),
    };
  }

  async resetPassword(token: string, newPassword: string) {
    const tokenHash = this.hashToken(token);
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
    });

    if (!record || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      }),
      this.prisma.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    this.jwtStrategy?.invalidate(record.userId, true);
    return { success: true };
  }

  async checkRecruiterDomain(emailInput: string) {
    const email = emailInput.trim().toLowerCase();
    const domain = extractEmailDomain(email);
    const valid = isCompanyWorkEmail(email);
    if (!valid) {
      return {
        validCompanyEmail: false,
        domain: domain || null,
        reason: 'Personal/free email domains (Gmail, Yahoo, Outlook, etc.) are not allowed. Use your official company email.',
        existingRecruiters: [] as Array<{ email: string; displayName: string | null; companyName: string | null }>,
        exactEmailExists: false,
      };
    }

    const existingExact = await this.prisma.user.findUnique({
      where: { email },
      select: { role: true, companyDomain: true },
    });
    const exactExists = Boolean(existingExact && existingExact.role === 'RECRUITER');
    // Do not enumerate other colleagues' recruiter email addresses on a public endpoint.
    return {
      validCompanyEmail: true,
      domain,
      existingRecruiters: [] as Array<{ email: string; displayName: string | null; companyName: string | null }>,
      exactEmailExists: exactExists,
    };
  }

  /**
   * Instant startup/recruiter access using a verified company domain email.
   * Multiple emails under the same @company domain are allowed, and if an account
   * already exists under that @company domain, the list is returned alongside login/signup.
   */
  async recruiterAuth(input: {
    email: string;
    password: string;
    fullName?: string;
    companyName?: string;
    mode?: 'auto' | 'login' | 'register';
  }) {
    const email = input.email.trim().toLowerCase();
    if (!isCompanyWorkEmail(email)) {
      throw new BadRequestException(
        'Recruiter login requires a company work email (e.g. name@yourstartup.com). Personal emails like Gmail/Yahoo are not allowed.',
      );
    }

    const domain = extractEmailDomain(email);
    const inferredCompany =
      input.companyName?.trim() ||
      domain
        .split('.')[0]
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());

    const sameDomainRecruiters = await this.prisma.user.findMany({
      where: { companyDomain: domain, role: 'RECRUITER' },
      orderBy: { createdAt: 'asc' },
      take: 15,
      select: { email: true, displayName: true, companyName: true },
    });

    if (input.mode === 'register') {
      throw new BadRequestException(
        'Recruiter account creation requires Email OTP verification. Request an OTP via /auth/recruiter/otp/request and verify it via /auth/recruiter/otp/verify.',
      );
    }

    const existing = await this.prisma.user.findUnique({
      where: { email },
      include: { settings: true },
    });

    if (existing && !(await this.purgeIfExpired(existing))) {
      if (existing.role === 'ADMIN') {
        throw new ForbiddenException('Admin accounts must sign in via Admin Console.');
      }
      if (existing.role !== 'RECRUITER') {
        throw new ForbiddenException(
          'Creating or activating a recruiter profile requires Email OTP verification first.',
        );
      }
      if (!existing.isActive) {
        throw new UnauthorizedException('Account is suspended.');
      }
      if (!existing.passwordHash) {
        throw new UnauthorizedException('This recruiter account uses Email + OTP sign-in. Request an OTP to log in.');
      }
      const valid = await bcrypt.compare(input.password, existing.passwordHash);
      if (!valid) {
        throw new UnauthorizedException('Invalid recruiter password.');
      }

      const updated = await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          companyDomain: existing.companyDomain || domain,
          companyName: existing.companyName || inferredCompany,
          lastLoginAt: new Date(),
          lastWebSeenAt: new Date(),
          lastClientSurface: 'WEB',
        },
        include: { settings: true },
      });

      const tokens = await this.issueTokens(updated.id, updated.email, 'RECRUITER');
      return {
        ...tokens,
        user: this.formatUserSummary(updated),
        settings: sanitizeSettingsForClient(updated.settings),
        sameDomainRecruiters: [],
        isNewUser: false,
      };
    }

    throw new BadRequestException(
      `No verified recruiter profile exists for ${email}. Recruiter accounts can only be created via Email + OTP verification.`,
    );
  }

  private getOtpStorageKey(scope: 'recruiter' | 'candidate', email: string): string {
    return `${scope}:otp:${email}`;
  }

  private async readOtpRecord(scope: 'recruiter' | 'candidate', email: string): Promise<OtpMemoryRecord | null> {
    const key = this.getOtpStorageKey(scope, email);
    const redis = this.queueService?.getRedisClient();
    if (redis) {
      try {
        const raw = await redis.get(key);
        if (raw) return JSON.parse(raw) as OtpMemoryRecord;
      } catch {
        // Fallback to process memory
      }
    }
    const mem = this.otpMemoryFallback.get(key);
    if (!mem) return null;
    if (mem.expiresAt <= Date.now()) {
      this.otpMemoryFallback.delete(key);
      return null;
    }
    return mem;
  }

  private async saveOtpRecord(
    scope: 'recruiter' | 'candidate',
    email: string,
    record: OtpMemoryRecord,
    ttlSeconds = 600,
  ): Promise<void> {
    const key = this.getOtpStorageKey(scope, email);
    if (this.otpMemoryFallback.size > 5000) {
      const now = Date.now();
      for (const [k, v] of this.otpMemoryFallback.entries()) {
        if (v.expiresAt <= now) this.otpMemoryFallback.delete(k);
      }
      if (this.otpMemoryFallback.size > 5000) {
        const oldest = this.otpMemoryFallback.keys().next().value;
        if (oldest) this.otpMemoryFallback.delete(oldest);
      }
    }
    this.otpMemoryFallback.set(key, record);
    const redis = this.queueService?.getRedisClient();
    if (redis) {
      try {
        await redis.set(key, JSON.stringify(record), 'EX', ttlSeconds);
      } catch {
        // Memory fallback already stored
      }
    }
  }

  private async deleteOtpRecord(scope: 'recruiter' | 'candidate', email: string): Promise<void> {
    const key = this.getOtpStorageKey(scope, email);
    this.otpMemoryFallback.delete(key);
    const redis = this.queueService?.getRedisClient();
    if (redis) {
      try {
        await redis.del(key);
      } catch {
        // ignore
      }
    }
  }

  private async generateAndStoreOtp(scope: 'recruiter' | 'candidate', email: string): Promise<string> {
    const previous = await this.readOtpRecord(scope, email);
    if (previous && Date.now() - previous.lastSentAt < 25_000 && process.env.NODE_ENV !== 'test') {
      throw new BadRequestException('Please wait 25 seconds before requesting another OTP.');
    }

    const otp = String(randomInt(100000, 999999));
    const codeHash = this.hashToken(`${scope}:${email}:${otp}`);
    await this.saveOtpRecord(scope, email, {
      codeHash,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
      lastSentAt: Date.now(),
    });
    return otp;
  }

  private async verifyAndConsumeOtp(scope: 'recruiter' | 'candidate', email: string, otp: string): Promise<void> {
    const key = this.getOtpStorageKey(scope, email);
    const attemptsKey = `${key}:attempts`;
    const record = await this.readOtpRecord(scope, email);
    if (!record || record.expiresAt <= Date.now()) {
      throw new UnauthorizedException('OTP expired or not requested. Please request a fresh 6-digit OTP.');
    }
    const redis = this.queueService?.getRedisClient();
    let attemptCount = record.attempts + 1;
    if (redis) {
      try {
        attemptCount = await redis.incr(attemptsKey);
        if (attemptCount === 1) await redis.expire(attemptsKey, 600);
      } catch {
        attemptCount = record.attempts + 1;
      }
    }
    if (attemptCount > 5 || record.attempts >= 5) {
      await this.deleteOtpRecord(scope, email);
      if (redis) await redis.del(attemptsKey).catch(() => undefined);
      throw new UnauthorizedException('Too many invalid OTP attempts. Please request a new OTP.');
    }

    const expectedBuf = Buffer.from(record.codeHash, 'hex');
    const providedBuf = Buffer.from(this.hashToken(`${scope}:${email}:${otp.trim()}`), 'hex');
    const matched = expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf);

    if (!matched) {
      await this.saveOtpRecord(scope, email, {
        ...record,
        attempts: attemptCount,
      });
      throw new UnauthorizedException('Invalid 6-digit OTP code. Please check and try again.');
    }

    await this.deleteOtpRecord(scope, email);
    if (redis) await redis.del(attemptsKey).catch(() => undefined);
  }

  private async dispatchRecruiterOtpEmail(
    email: string,
    otp: string,
    domain: string,
    purpose: 'login' | 'register',
  ): Promise<MailDeliveryDriver> {
    if (this.mailerService) {
      const result = await this.mailerService.sendRecruiterOtpEmail({
        to: email,
        otp,
        companyDomain: domain,
        purpose,
      });
      return result.delivery;
    }
    if (process.env.NODE_ENV !== 'production') {
      this.logger.log(`[RECRUITER OTP] ${email} (@${domain}) -> ${otp} (valid 10m)`);
    }
    return 'CONSOLE_DEV';
  }

  async requestRecruiterOtp(input: { email: string; purpose?: 'login' | 'register' }) {
    const email = input.email.trim().toLowerCase();
    if (!isCompanyWorkEmail(email)) {
      throw new BadRequestException(
        'Recruiter access requires a company work email (e.g. name@yourstartup.com). Personal emails like Gmail/Yahoo are not allowed.',
      );
    }

    const purpose = input.purpose ?? 'login';
    const domain = extractEmailDomain(email);

    const sameDomainRecruiters = await this.prisma.user.findMany({
      where: { companyDomain: domain, role: 'RECRUITER' },
      orderBy: { createdAt: 'asc' },
      take: 15,
      select: { email: true, displayName: true, companyName: true },
    });

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing?.role === 'ADMIN') {
      throw new ForbiddenException('Admin accounts cannot use Recruiter OTP sign-in.');
    }
    if (existing && !existing.isActive) {
      throw new UnauthorizedException('This account has been suspended by an administrator.');
    }

    if (purpose === 'login' && !existing) {
      throw new BadRequestException(
        `No recruiter profile found for ${email}. Switch to Register to create a new @${domain} recruiter profile with OTP.`,
      );
    }

    if (purpose === 'register' && existing && existing.role === 'RECRUITER') {
      throw new ConflictException(
        `A recruiter profile already exists for ${email}. Switch to Login to sign in with OTP.`,
      );
    }

    const otp = await this.generateAndStoreOtp('recruiter', email);

    const delivery = await this.dispatchRecruiterOtpEmail(email, otp, domain, purpose);
    const isDevMode = process.env.NODE_ENV !== 'production';

    return {
      sent: true,
      email,
      domain,
      purpose,
      expiresInSeconds: 600,
      delivery,
      sameDomainRecruiters: [],
      ...(isDevMode && delivery === 'CONSOLE_DEV' ? { devOtp: otp } : {}),
    };
  }

  async verifyRecruiterOtp(input: {
    email: string;
    otp: string;
    purpose?: 'login' | 'register';
    fullName?: string;
    companyName?: string;
  }) {
    const email = input.email.trim().toLowerCase();
    if (!isCompanyWorkEmail(email)) {
      throw new BadRequestException(
        'Recruiter access requires a company work email (e.g. name@yourstartup.com).',
      );
    }

    await this.verifyAndConsumeOtp('recruiter', email, input.otp);

    const domain = extractEmailDomain(email);
    const inferredCompany =
      input.companyName?.trim() ||
      domain
        .split('.')[0]
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
    const displayName = input.fullName?.trim() || email.split('@')[0];

    const sameDomainRecruiters = await this.prisma.user.findMany({
      where: { companyDomain: domain, role: 'RECRUITER' },
      orderBy: { createdAt: 'asc' },
      take: 15,
      select: { email: true, displayName: true, companyName: true },
    });

    const existing = await this.prisma.user.findUnique({
      where: { email },
      include: { settings: true },
    });

    if (existing && !(await this.purgeIfExpired(existing))) {
      if (existing.role === 'ADMIN') {
        throw new ForbiddenException('Admin accounts must sign in via Admin Console.');
      }
      if (!existing.isActive) {
        throw new UnauthorizedException('This account has been suspended.');
      }

      const updated = await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          role: 'RECRUITER',
          displayName: input.fullName?.trim() || existing.displayName || displayName,
          companyDomain: existing.companyDomain || domain,
          companyName: input.companyName?.trim() || existing.companyName || inferredCompany,
          lastLoginAt: new Date(),
          lastWebSeenAt: new Date(),
          lastClientSurface: 'WEB',
        },
        include: { settings: true },
      });

      const tokens = await this.issueTokens(updated.id, updated.email, 'RECRUITER');
      return {
        ...tokens,
        user: this.formatUserSummary(updated),
        settings: sanitizeSettingsForClient(updated.settings),
        sameDomainRecruiters,
        isNewUser: false,
      };
    }

    if (input.purpose === 'login') {
      throw new BadRequestException(
        `No recruiter profile found for ${email}. Please switch to Register to create your recruiter profile.`,
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      return tx.user.create({
        data: {
          email,
          passwordHash: null,
          role: 'RECRUITER',
          authProvider: 'LOCAL',
          displayName,
          companyDomain: domain,
          companyName: inferredCompany,
          lastLoginAt: new Date(),
          lastWebSeenAt: new Date(),
          lastClientSurface: 'WEB',
          settings: {
            create: {
              automationMode: 'APPROVAL',
              aiProvider: process.env.AI_PROVIDER || 'auto',
            },
          },
        },
        include: { settings: true },
      });
    });

    const tokens = await this.issueTokens(created.id, created.email, 'RECRUITER');
    return {
      ...tokens,
      user: this.formatUserSummary(created),
      settings: sanitizeSettingsForClient(created.settings),
      sameDomainRecruiters,
      isNewUser: true,
    };
  }

  private async dispatchCandidateOtpEmail(
    email: string,
    otp: string,
    purpose: 'login' | 'register' | 'auto',
  ): Promise<MailDeliveryDriver> {
    if (this.mailerService) {
      const result = await this.mailerService.sendCandidateOtpEmail({
        to: email,
        otp,
        purpose,
      });
      return result.delivery;
    }
    if (process.env.NODE_ENV !== 'production') {
      this.logger.log(`[CANDIDATE OTP] ${email} (${purpose}) -> ${otp} (valid 10m)`);
    }
    return 'CONSOLE_DEV';
  }

  async requestCandidateOtp(input: { email: string; purpose?: 'login' | 'register' | 'auto' }) {
    const email = input.email.trim().toLowerCase();
    const purpose = input.purpose ?? 'auto';
    const rawExisting = await this.prisma.user.findUnique({ where: { email } });
    const existing = rawExisting && !(await this.purgeIfExpired(rawExisting)) ? rawExisting : null;

    if (existing?.role === 'ADMIN') {
      throw new ForbiddenException('Admin accounts must sign in via Admin Console.');
    }
    if (existing && !existing.isActive) {
      throw new UnauthorizedException('This account has been suspended by an administrator.');
    }
    if (purpose === 'login' && !existing) {
      throw new BadRequestException(
        `No JobSpirit account found for ${email}. Check your email spelling or switch to Create Account.`,
      );
    }
    if (purpose === 'register' && existing) {
      throw new ConflictException(`An account already exists for ${email}. Please sign in instead.`);
    }

    const otp = await this.generateAndStoreOtp('candidate', email);
    const delivery = await this.dispatchCandidateOtpEmail(email, otp, purpose);
    const isDevMode = process.env.NODE_ENV !== 'production';

    return {
      sent: true,
      email,
      purpose,
      existingAccount: Boolean(existing),
      expiresInSeconds: 600,
      delivery,
      ...(isDevMode && delivery === 'CONSOLE_DEV' ? { devOtp: otp } : {}),
    };
  }

  async verifyCandidateOtp(input: {
    email: string;
    otp: string;
    purpose?: 'login' | 'register' | 'auto';
    fullName?: string;
    clientSurface?: 'WEB' | 'EXTENSION';
  }) {
    const email = input.email.trim().toLowerCase();
    const purpose = input.purpose ?? 'auto';
    const surface = input.clientSurface === 'EXTENSION' ? 'EXTENSION' : 'WEB';
    await this.verifyAndConsumeOtp('candidate', email, input.otp);

    const existing = await this.prisma.user.findUnique({
      where: { email },
      include: { settings: true },
    });

    const seenPatch =
      surface === 'EXTENSION'
        ? { lastExtensionSeenAt: new Date(), lastClientSurface: 'EXTENSION' }
        : { lastWebSeenAt: new Date(), lastClientSurface: 'WEB' };

    if (existing && !(await this.purgeIfExpired(existing))) {
      if (existing.role === 'ADMIN') {
        throw new ForbiddenException('Admin accounts must sign in via Admin Console.');
      }
      if (!existing.isActive) {
        throw new UnauthorizedException('This account has been suspended by an administrator.');
      }

      const updated = await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          ...(input.fullName?.trim() && !existing.displayName ? { displayName: input.fullName.trim() } : {}),
          lastLoginAt: new Date(),
          ...seenPatch,
        },
        include: { settings: true },
      });

      const plan = await this.getActivePlanForUser(updated.id);
      const tokens = await this.issueTokens(updated.id, updated.email, updated.role);
      return {
        ...tokens,
        user: this.formatUserSummary(updated, plan),
        settings: sanitizeSettingsForClient(updated.settings),
        isNewUser: false,
      };
    }

    if (purpose === 'login') {
      throw new BadRequestException(`No JobSpirit account found for ${email}. Please sign up first.`);
    }

    const cleanName = input.fullName?.trim() || email.split('@')[0];
    const created = await this.prisma.$transaction(async (tx) => {
      return tx.user.create({
        data: {
          email,
          passwordHash: null,
          role: 'USER',
          authProvider: 'LOCAL',
          displayName: cleanName,
          lastLoginAt: new Date(),
          ...seenPatch,
          settings: {
            create: {
              automationMode: 'APPROVAL',
              aiProvider: process.env.AI_PROVIDER || 'auto',
            },
          },
          profiles: {
            create: {
              fullName: cleanName,
              email,
              isDefault: true,
            },
          },
        },
        include: { settings: true },
      });
    });

    const tokens = await this.issueTokens(created.id, created.email, created.role);
    return {
      ...tokens,
      user: this.formatUserSummary(created),
      settings: sanitizeSettingsForClient(created.settings),
      isNewUser: true,
    };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        authProvider: true,
        displayName: true,
        avatarUrl: true,
        companyDomain: true,
        companyName: true,
        deletionRequestedAt: true,
        scheduledDeletionAt: true,
        isActive: true,
        createdAt: true,
        settings: true,
      },
    });
    if (!user || (await this.purgeIfExpired(user))) throw new UnauthorizedException('User not found');
    const plan = await this.getActivePlanForUser(user.id);
    return {
      ...this.formatUserSummary(user, plan),
      settings: sanitizeSettingsForClient(user.settings),
    };
  }
}
