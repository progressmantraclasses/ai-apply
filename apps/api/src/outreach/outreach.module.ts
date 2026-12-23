import {
  BadRequestException,
  Body,
  ConflictException,
  ForbiddenException,
  Controller,
  Delete,
  type ExecutionContext,
  Get,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { limitAdvice } from '@applypilot/config';
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { z } from 'zod';
import { AIModule, AIService } from '../ai/ai.module';
import type { OutreachChannel, OutreachTone } from '../ai/ai-provider';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { decryptSecret, encryptSecret } from '../common/ai-keys.util';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { guardAiOutput, looksLikePromptLeak, sanitizeUntrusted } from '../common/ai-guard';
import { MockAIProvider, buildTemplateOutreach } from '../ai/ai-provider';
import { type EmailIntent, type OutreachInput, type OutreachOutput, TEMPLATE_VARIABLES, writeOutreach } from '../ai/quality/email-engine';
import { writeLinkedIn } from '../ai/quality/linkedin-engine';
import { templateSubjects } from '../ai/quality/outreach-template';
import { buildOutreachBank, digestContext, dropPrivateLines, roleFromText } from '../ai/quality/outreach-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { jwtAccessSecret } from '../common/security';
import { loadUserPlan, startOfUtcDay } from '../common/plan-limits';
import { PrismaService } from '../prisma/prisma.module';
import { ProfilesModule, ProfilesService } from '../profiles/profiles.module';
import { LocalStorageService } from '../storage/storage.module';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const MailComposer = require('nodemailer/lib/mail-composer') as new (options: Record<string, unknown>) => {
  compile(): { build(cb: (err: Error | null, msg: Buffer) => void): void };
};

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const STATE_TTL_MS = 10 * 60 * 1000;
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test((value || '').trim()) && value.length <= 254;
}

function stateSecret(): string {
  return createHash('sha256').update(`${jwtAccessSecret()}:gmail-oauth-state-v1`).digest('hex');
}

const usedOAuthStateNonces = new Map<string, number>();

/** Signed, short-lived, single-use OAuth `state` so the public callback prevents CSRF and replay. */
export function signOAuthState(userId: string, now = Date.now()): string {
  const jti = randomBytes(16).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ u: userId, e: now + STATE_TTL_MS, j: jti })).toString('base64url');
  const sig = createHmac('sha256', stateSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyOAuthState(state: string, now = Date.now()): string | null {
  const [payload, sig] = (state || '').split('.');
  if (!payload || !sig) return null;
  const expected = createHmac('sha256', stateSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: string;
      e?: number;
      j?: string;
    };
    if (!data.u || !data.e || data.e < now) return null;
    if (data.j) {
      if (usedOAuthStateNonces.has(data.j)) return null;
      if (usedOAuthStateNonces.size > 5000) {
        for (const [k, exp] of usedOAuthStateNonces.entries()) {
          if (exp < now) usedOAuthStateNonces.delete(k);
        }
      }
      usedOAuthStateNonces.set(data.j, data.e);
    }
    return data.u;
  } catch {
    return null;
  }
}

export async function buildRawMessage(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachment?: { filename: string; content: Buffer; contentType?: string } | null;
}): Promise<string> {
  const composer = new MailComposer({
    from: input.from,
    to: input.to,
    subject: input.subject,
    text: input.text,
    ...(input.attachment
      ? {
          attachments: [
            {
              filename: input.attachment.filename,
              content: input.attachment.content,
              ...(input.attachment.contentType ? { contentType: input.attachment.contentType } : {}),
            },
          ],
        }
      : {}),
  });
  const buf = await new Promise<Buffer>((resolve, reject) =>
    composer.compile().build((err, msg) => (err ? reject(err) : resolve(msg))),
  );
  return buf.toString('base64url');
}

const channelEnum = z.enum(['EMAIL', 'LINKEDIN']);
const generateSchema = z.object({
  channel: channelEnum,
  tone: z.enum(['professional', 'friendly', 'concise']).default('professional'),
  profileId: z.string().uuid().optional(),
  recruiterName: z.string().trim().max(120).optional(),
  company: z.string().trim().max(160).optional(),
  roleTitle: z.string().trim().max(160).optional(),
  context: z.string().max(12000).optional(),
  contextKind: z.enum(['JD', 'POST', 'NONE']).default('NONE'),
  senderNote: z.string().max(400).optional(),
  sourceUrl: z.string().max(1000).optional(),
  variant: z.enum(['dm', 'note']).optional(),
  maxChars: z.number().int().min(50).max(900).optional(),
  /** What the message is for. Each intent has its own structure and length. */
  intent: z.enum(['COLD', 'REFERRAL', 'FOLLOW_UP', 'THANK_YOU', 'REPLY']).default('COLD'),
  /** Use the resume tailored for this job (if one exists) as the source of facts. */
  jobId: z.string().uuid().optional(),
  /** The user's own template. `asis` only fills {{variables}}; `improve` keeps their wording and sharpens it. */
  templateId: z.string().uuid().optional(),
  template: z.object({ subject: z.string().max(200).optional(), body: z.string().min(10).max(4000) }).optional(),
  templateMode: z.enum(['asis', 'improve']).default('improve'),
  /** Return a draft built from the user's own facts right away, without calling an AI model. */
  instant: z.boolean().optional(),
  conversation: z
    .array(z.object({ from: z.enum(['me', 'them']), text: z.string().trim().min(1).max(1200) }))
    .max(5)
    .optional(),
});
const templateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  intent: z.enum(['COLD', 'REFERRAL', 'FOLLOW_UP', 'THANK_YOU', 'REPLY']).default('COLD'),
  subject: z.string().max(200).default(''),
  body: z.string().trim().min(10).max(4000),
});
const sendSchema = z.object({
  to: z.string().trim().max(254),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(10).max(8000),
  attachResume: z.boolean().default(true),
  resumeId: z.string().uuid().optional(),
  recipientName: z.string().trim().max(120).optional(),
  company: z.string().trim().max(160).optional(),
  roleTitle: z.string().trim().max(160).optional(),
  contextKind: z.enum(['JD', 'POST', 'NONE']).optional(),
  sourceUrl: z.string().max(1000).optional(),
  allowDuplicate: z.boolean().default(false),
});
const testSendSchema = sendSchema.omit({ to: true, allowDuplicate: true });
const logSchema = z.object({
  channel: channelEnum.default('LINKEDIN'),
  body: z.string().trim().min(1).max(8000),
  recipientName: z.string().trim().max(120).optional(),
  recipientLinkedin: z.string().trim().max(500).optional(),
  company: z.string().trim().max(160).optional(),
  roleTitle: z.string().trim().max(160).optional(),
  sourceUrl: z.string().max(1000).optional(),
  contextKind: z.enum(['JD', 'POST', 'NONE']).optional(),
});

type GenerateInput = z.infer<typeof generateSchema>;
type SendInput = z.infer<typeof sendSchema>;

const RESUME_SELECT = { id: true, fileName: true, parsedText: true, parsedData: true, profileId: true } as const;

/** The instant draft and the AI draft for one click ask for the same rows; so does the prefetch just before it. */
const CONTEXT_TTL_MS = 15_000;

const isInstantRequest = (ctx: ExecutionContext): boolean =>
  (ctx.switchToHttp().getRequest<{ body?: { instant?: unknown } }>().body?.instant ?? false) === true;

@Injectable()
export class GmailService {
  private readonly logger = new Logger(GmailService.name);

  constructor(private readonly prisma: PrismaService) {}

  private creds() {
    const clientId = (process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
    const redirectUri = (
      process.env.GMAIL_REDIRECT_URI ||
      `${(process.env.API_PUBLIC_URL || `http://localhost:${process.env.API_PORT || 4000}`).replace(/\/$/, '')}/api/v1/outreach/gmail/callback`
    ).trim();
    return { clientId, clientSecret, redirectUri };
  }

  isConfigured(): boolean {
    const c = this.creds();
    return Boolean(c.clientId && c.clientSecret);
  }

  getAuthUrl(userId: string): { url: string; redirectUri: string } {
    const c = this.creds();
    if (!c.clientId || !c.clientSecret) {
      throw new ServiceUnavailableException(
        'Gmail connect is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the API server.',
      );
    }
    const params = new URLSearchParams({
      client_id: c.clientId,
      redirect_uri: c.redirectUri,
      response_type: 'code',
      scope: `openid email ${GMAIL_SEND_SCOPE}`,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state: signOAuthState(userId),
    });
    return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, redirectUri: c.redirectUri };
  }

  async handleCallback(code: string, state: string): Promise<{ userId: string; email: string }> {
    const userId = verifyOAuthState(state);
    if (!userId) throw new BadRequestException('Invalid or expired Gmail connect session. Please try again.');
    const c = this.creds();
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: c.clientId,
        client_secret: c.clientSecret,
        redirect_uri: c.redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(15000),
    });
    const tokens = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      id_token?: string;
      error_description?: string;
    };
    if (!res.ok || !tokens.access_token) {
      throw new BadRequestException(`Google rejected the authorization: ${tokens.error_description || res.status}`);
    }
    if (!(tokens.scope || '').includes(GMAIL_SEND_SCOPE)) {
      throw new BadRequestException('Gmail send permission was not granted. Please allow "Send email on your behalf".');
    }
    let email = '';
    try {
      const payload = JSON.parse(Buffer.from((tokens.id_token || '').split('.')[1] || '', 'base64url').toString('utf8'));
      email = String(payload.email || '');
    } catch {
      /* fall through */
    }
    if (!email) throw new BadRequestException('Could not read the Gmail address from Google.');

    const existing = await this.prisma.gmailConnection.findUnique({ where: { userId } });
    const refresh = tokens.refresh_token || (existing ? decryptSecret(existing.refreshTokenEnc) : undefined);
    if (!refresh) {
      throw new BadRequestException(
        'Google did not return a refresh token. Remove ApplyJobs from your Google Account access and connect again.',
      );
    }
    const data = {
      googleEmail: email,
      refreshTokenEnc: encryptSecret(refresh),
      accessTokenEnc: encryptSecret(tokens.access_token),
      accessExpiresAt: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000),
      scope: tokens.scope ?? null,
    };
    await this.prisma.gmailConnection.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    return { userId, email };
  }

  async status(userId: string) {
    const conn = await this.prisma.gmailConnection.findUnique({
      where: { userId },
      select: { googleEmail: true, createdAt: true },
    });
    return {
      serverConfigured: this.isConfigured(),
      connected: Boolean(conn),
      email: conn?.googleEmail ?? null,
      connectedAt: conn?.createdAt ?? null,
    };
  }

  async disconnect(userId: string) {
    const conn = await this.prisma.gmailConnection.findUnique({ where: { userId } });
    if (conn) {
      const refresh = decryptSecret(conn.refreshTokenEnc);
      if (refresh) {
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, {
          method: 'POST',
          signal: AbortSignal.timeout(8000),
        }).catch(() => undefined);
      }
      await this.prisma.gmailConnection.delete({ where: { userId } });
    }
    return { disconnected: true };
  }

  private async getAccessToken(userId: string): Promise<{ token: string; email: string }> {
    const conn = await this.prisma.gmailConnection.findUnique({ where: { userId } });
    if (!conn) throw new BadRequestException('Gmail is not connected. Connect Gmail first.');
    const cached = decryptSecret(conn.accessTokenEnc ?? undefined);
    if (cached && conn.accessExpiresAt && conn.accessExpiresAt.getTime() - Date.now() > 60_000) {
      return { token: cached, email: conn.googleEmail };
    }
    const refresh = decryptSecret(conn.refreshTokenEnc);
    if (!refresh) throw new BadRequestException('Stored Gmail credentials are unreadable. Reconnect Gmail.');
    const c = this.creds();
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: c.clientId,
        client_secret: c.clientSecret,
        refresh_token: refresh,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !json.access_token) {
      if (json.error === 'invalid_grant') {
        await this.prisma.gmailConnection.delete({ where: { userId } }).catch(() => undefined);
        throw new BadRequestException('Gmail access was revoked or expired. Please reconnect Gmail.');
      }
      throw new ServiceUnavailableException(`Could not refresh Gmail access (${json.error || res.status}).`);
    }
    await this.prisma.gmailConnection.update({
      where: { userId },
      data: {
        accessTokenEnc: encryptSecret(json.access_token),
        accessExpiresAt: new Date(Date.now() + (json.expires_in ?? 3600) * 1000),
      },
    });
    return { token: json.access_token, email: conn.googleEmail };
  }

  async send(
    userId: string,
    input: {
      to: string;
      subject: string;
      text: string;
      fromName?: string;
      attachment?: { filename: string; content: Buffer; contentType?: string } | null;
    },
  ): Promise<{ messageId: string; from: string }> {
    const { token, email } = await this.getAccessToken(userId);
    const safeName = (input.fromName || '').replace(/["<>\r\n]/g, '').trim();
    const from = safeName ? `"${safeName}" <${email}>` : email;
    const raw = await buildRawMessage({
      from,
      to: input.to,
      subject: input.subject.replace(/[\r\n]+/g, ' '),
      text: input.text,
      attachment: input.attachment,
    });
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(20000),
    });
    const json = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!res.ok || !json.id) {
      const msg = json.error?.message || `HTTP ${res.status}`;
      this.logger.warn(`Gmail send failed for user ${userId}: ${msg}`);
      throw new ServiceUnavailableException(`Gmail could not send the email: ${msg}`);
    }
    return { messageId: json.id, from: email };
  }
}

const draftTask = (channel: 'EMAIL' | 'LINKEDIN') => (channel === 'EMAIL' ? 'OUTREACH_EMAIL' : 'OUTREACH_LINKEDIN');

@Injectable()
export class OutreachService {
  private readonly logger = new Logger(OutreachService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AIService,
    private readonly profiles: ProfilesService,
    private readonly gmail: GmailService,
    private readonly storage: LocalStorageService,
  ) {}

  private dailyLimit(): number {
    return Number(process.env.OUTREACH_DAILY_EMAIL_LIMIT || 30);
  }

  private async resolveProfile(userId: string, profileId?: string): Promise<CandidateProfileDto> {
    if (profileId) return (await this.profiles.getById(userId, profileId)) as unknown as CandidateProfileDto;
    const list = (await this.profiles.list(userId)) as unknown as CandidateProfileDto[];
    if (!list.length) {
      throw new BadRequestException('Create your profile first (Profile page) so outreach can use your real details.');
    }
    return list[0];
  }

  private readonly contextCache = new Map<string, { at: number; value: ReturnType<OutreachService['fetchContext']> }>();
  private readonly inFlight = new Map<string, ReturnType<OutreachService['writeDraft']>>();

  /**
   * The resume tailored for this job, when there is one: by job id, or (the extension only knows what is on the page)
   * by the company and role the user is writing about.
   */
  private async tailoredResume(userId: string, input: GenerateInput) {
    if (input.jobId) {
      return this.prisma.resume.findFirst({
        where: { userId, kind: 'TAILORED', jobId: input.jobId },
        orderBy: { createdAt: 'desc' },
        select: RESUME_SELECT,
      });
    }
    const company = input.company?.trim();
    const role = (input.roleTitle ?? '').toLowerCase().match(/[a-z0-9+#]{2,}/g) ?? [];
    if (!company || !role.length) return null;
    const mine = await this.prisma.resume.findMany({
      where: { userId, kind: 'TAILORED', jobId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { id: true, jobId: true },
    });
    if (!mine.length) return null;
    const jobs = await this.prisma.job.findMany({
      where: { id: { in: mine.map((r) => r.jobId as string) }, companyName: { equals: company, mode: 'insensitive' } },
      select: { id: true, title: true },
    });
    const sameRole = new Set(
      jobs
        .filter((j) => {
          const title = new Set(j.title.toLowerCase().match(/[a-z0-9+#]{2,}/g) ?? []);
          return role.filter((w) => title.has(w)).length >= Math.max(1, Math.ceil(role.length * 0.6));
        })
        .map((j) => j.id),
    );
    const match = mine.find((r) => r.jobId && sameRole.has(r.jobId));
    return match ? this.prisma.resume.findFirst({ where: { id: match.id, userId }, select: RESUME_SELECT }) : null;
  }

  private async fetchContext(userId: string, input: GenerateInput) {
    const [profile, tailored, defaultResume, profileResume, recent, savedTemplate] = await Promise.all([
      this.resolveProfile(userId, input.profileId),
      this.tailoredResume(userId, input).catch(() => null),
      this.prisma.resume.findFirst({ where: { userId, isDefault: true }, select: RESUME_SELECT }),
      input.profileId
        ? this.prisma.resume.findFirst({ where: { userId, profileId: input.profileId, kind: { not: 'TAILORED' } }, orderBy: { createdAt: 'desc' }, select: RESUME_SELECT })
        : null,
      this.prisma.outreachMessage.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 6, select: { body: true } }),
      !input.template && input.templateId ? this.prisma.emailTemplate.findFirst({ where: { id: input.templateId, userId } }) : null,
    ]);
    // The default resume, unless it belongs to another profile and the chosen profile has its own.
    const defaultFits = defaultResume && (!defaultResume.profileId || !input.profileId || defaultResume.profileId === input.profileId);
    const resume = tailored ?? (defaultFits ? defaultResume : (profileResume ?? defaultResume));
    return { profile, resume, usedTailored: Boolean(tailored), recent: recent.map((r) => r.body), savedTemplate };
  }

  private loadContext(userId: string, input: GenerateInput) {
    const key = JSON.stringify([userId, input.profileId, input.jobId, input.company, input.roleTitle, input.template ? null : input.templateId]);
    const now = Date.now();
    const hit = this.contextCache.get(key);
    if (hit && now - hit.at < CONTEXT_TTL_MS) return hit.value;
    for (const [k, v] of this.contextCache) if (now - v.at >= CONTEXT_TTL_MS || this.contextCache.size > 500) this.contextCache.delete(k);
    const value = this.fetchContext(userId, input);
    this.contextCache.set(key, { at: now, value });
    value.catch(() => this.contextCache.delete(key));
    return value;
  }

  /** AI-written drafts per day and channel. Instant drafts and the user's own template filled as is cost nothing and are not counted. */
  private async assertDraftQuota(userId: string, input: GenerateInput): Promise<void> {
    const { planCode, hasOwnKey, limits } = await loadUserPlan(this.prisma, userId);
    const email = input.channel === 'EMAIL';
    const limit = email ? limits.aiEmailsPerDay : limits.linkedinMessagesPerDay;
    if (limit === null) return;
    const used = await this.prisma.aiGeneration.count({
      where: { userId, taskType: draftTask(input.channel), createdAt: { gte: startOfUtcDay() } },
    });
    if (used < limit) return;
    throw new ForbiddenException({
      statusCode: 403,
      code: 'OUTREACH_DAILY_LIMIT_REACHED',
      message: `Daily limit of ${limit} AI ${email ? 'emails' : 'LinkedIn messages'} reached. ${limitAdvice(planCode, hasOwnKey)}`,
    });
  }

  /** Same request twice at once (double click, two open windows) shares one model call. */
  generate(userId: string, input: GenerateInput) {
    if (input.instant) return this.writeDraft(userId, input);
    const key = createHash('sha256').update(JSON.stringify([userId, input])).digest('hex');
    const running = this.inFlight.get(key);
    if (running) return running;
    const started = this.assertDraftQuota(userId, input)
      .then(() => this.writeDraft(userId, input))
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, started);
    return started;
  }

  private async writeDraft(userId: string, input: GenerateInput) {
    const [{ profile, resume, usedTailored, recent, savedTemplate }, provider] = await Promise.all([
      this.loadContext(userId, input),
      input.instant ? null : this.ai.getProviderForUser(userId),
    ]);
    // Everything the user pasted or read off a page is untrusted: strip instruction-like text and fence it as data.
    const oneLine = (v?: string) => sanitizeUntrusted(v, 120).text.replace(/\s+/g, ' ') || undefined;
    const context = input.context ? sanitizeUntrusted(input.context, 12000).text || undefined : undefined;
    const roleTitle = oneLine(input.roleTitle) ?? (input.contextKind !== 'NONE' ? roleFromText(context) : undefined);
    const company = oneLine(input.company);
    const conversation = input.conversation?.map((m) => ({ from: m.from, text: sanitizeUntrusted(m.text, 1200).text }));
    const senderNote = input.senderNote ? sanitizeUntrusted(input.senderNote, 400).text : undefined;
    const target = [roleTitle, company, context].filter(Boolean).join('\n');
    const params = {
      channel: input.channel as OutreachChannel,
      tone: input.tone as OutreachTone,
      intent: input.intent,
      profile,
      resumeText: resume?.parsedText,
      resumeData: resume?.parsedData ?? undefined,
      conversation,
      variant: input.variant,
      maxChars: input.maxChars,
      recruiterName: oneLine(input.recruiterName),
      company,
      roleTitle,
      context,
      contextKind: input.contextKind,
      senderNote,
    };
    const allowedUrls = [profile.linkedinUrl, profile.githubUrl, profile.portfolioUrl].filter((u): u is string => Boolean(u));
    const resumeRef = resume ? { id: resume.id, fileName: resume.fileName } : null;
    const grounding = {
      profileId: profile.id,
      hasResumeText: Boolean(resume?.parsedText),
      hasResumeData: Boolean(resume?.parsedData),
      usedConversation: Boolean(input.conversation?.length),
      usedTailoredResume: usedTailored,
    };
    const template = input.template
      ? { subject: input.template.subject, body: input.template.body, mode: input.templateMode }
      : savedTemplate
        ? { subject: savedTemplate.subject, body: savedTemplate.body, mode: input.templateMode }
        : undefined;
    const bank = buildOutreachBank({ profile, resumeData: resume?.parsedData, resumeText: resume?.parsedText ? dropPrivateLines(resume.parsedText) : null, target });
    const engineInput: OutreachInput = {
      channel: input.channel,
      intent: input.intent as EmailIntent,
      tone: input.tone,
      recruiterName: params.recruiterName,
      company,
      roleTitle,
      // The email engine picks from the full text itself; the LinkedIn one is given the parts that matter.
      context: input.channel === 'LINKEDIN' && context ? digestContext(context, 3000, roleTitle) : context,
      contextKind: input.contextKind,
      senderNote,
      conversation,
      variant: input.variant,
      maxChars: input.maxChars,
      template,
      recentMessages: recent,
    };

    /** No model: the user's own facts (or their own template with the variables filled). */
    const localDraft = async (): Promise<OutreachOutput> => {
      const filled = template
        ? await writeOutreach({ ...engineInput, template: { ...template, mode: 'asis' } }, { provider: new MockAIProvider(), bank, profile })
        : null;
      if (filled) return filled;
      const d = buildTemplateOutreach(params);
      return { subject: d.subject, subjectOptions: templateSubjects(params, d.subject), body: d.body, mode: 'generated', quality: { attempts: 0, passed: true, issues: [] } };
    };
    const respond = (out: OutreachOutput, from: { provider: string; model: string; usedTemplate: boolean; instant?: boolean }) => {
      const body = guardAiOutput(out.body, { allowedUrls, maxLen: 4000 });
      const clean = (s: string) => guardAiOutput(s, { maxLen: 200 }).replace(/\s+/g, ' ');
      return {
        channel: input.channel,
        intent: input.intent,
        subject: clean(out.subject || ''),
        subjectOptions: out.subjectOptions.map(clean).filter(Boolean),
        body,
        charCount: body.length,
        provider: from.provider,
        model: from.model,
        usedTemplate: from.usedTemplate,
        /** True when no AI model wrote this text. */
        instant: from.instant ?? false,
        mode: out.mode,
        changes: out.changes,
        userClaimWarnings: out.userClaimWarnings,
        quality: out.quality,
        resume: resumeRef,
        grounding,
      };
    };
    const local = { provider: 'mock', model: 'grounded-template', usedTemplate: true, instant: true };
    if (input.instant || !provider) return respond(await localDraft(), local);

    let v2: OutreachOutput | null = null;
    try {
      v2 =
        input.channel === 'LINKEDIN' && !template
          ? await writeLinkedIn(engineInput, { provider, bank, profile })
          : await writeOutreach(engineInput, { provider, bank, profile });
    } catch (err) {
      this.logger.warn(`Outreach draft failed, using the grounded draft: ${err instanceof Error ? err.message.slice(0, 200) : 'unknown error'}`);
    }
    // Output guard: no secrets / HTML / foreign links, and never a leaked system prompt.
    if (v2 && !looksLikePromptLeak(v2.body) && !looksLikePromptLeak(v2.subject || '')) {
      const out = respond(v2, { provider: provider.providerName, model: provider.modelName, usedTemplate: false });
      if (out.body) {
        if (out.mode !== 'template-filled') {
          await this.ai
            .logGeneration({
              userId,
              provider: out.provider,
              model: out.model,
              taskType: draftTask(input.channel),
              inputMetadata: { intent: input.intent },
              output: { chars: out.charCount },
            })
            .catch((err: Error) => this.logger.warn(`Could not count an outreach draft: ${err.message}`));
        }
        return out;
      }
    }
    // Asking the same provider again with an older prompt only made people wait longer; this draft is already grounded.
    return respond(await localDraft(), local);
  }

  // ---- user email templates ---------------------------------------------------------------------------------------
  listTemplates(userId: string) {
    return this.prisma.emailTemplate.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: 50 });
  }

  async saveTemplate(userId: string, input: z.infer<typeof templateSchema>) {
    // Reject variables we cannot fill so a template never reaches a recruiter with a raw {{placeholder}} in it.
    const used = [...`${input.subject}\n${input.body}`.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase());
    const unknown = used.filter((v) => !(TEMPLATE_VARIABLES as readonly string[]).includes(v));
    if (unknown.length) {
      throw new BadRequestException(`Unknown template variable(s): ${[...new Set(unknown)].join(', ')}. Allowed: ${TEMPLATE_VARIABLES.join(', ')}`);
    }
    const count = await this.prisma.emailTemplate.count({ where: { userId } });
    if (count >= 30) throw new BadRequestException('You can keep up to 30 templates. Delete one first.');
    return this.prisma.emailTemplate.create({ data: { userId, name: input.name, intent: input.intent, subject: input.subject, body: input.body } });
  }

  async deleteTemplate(userId: string, id: string) {
    await this.prisma.emailTemplate.deleteMany({ where: { id, userId } });
    return { ok: true };
  }

  private async loadAttachment(userId: string, attach: boolean, resumeId?: string) {
    if (!attach) return { attachment: null, warning: null as string | null };
    const resume = await this.prisma.resume.findFirst({
      where: resumeId ? { id: resumeId, userId } : { userId, isDefault: true },
      select: { fileName: true, storagePath: true, fileType: true },
    });
    if (!resume) {
      return { attachment: null, warning: 'No resume found to attach. Upload one on the Resumes page.' };
    }
    try {
      const content = await this.storage.read(resume.storagePath);
      return {
        attachment: { filename: resume.fileName, content, contentType: resume.fileType || undefined },
        warning: null,
      };
    } catch {
      return { attachment: null, warning: 'Resume file could not be read from storage; sent without attachment.' };
    }
  }

  private async displayName(userId: string): Promise<string | undefined> {
    const profile = await this.prisma.candidateProfile.findFirst({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      select: { fullName: true },
    });
    return profile?.fullName;
  }

  async send(userId: string, input: SendInput) {
    const to = input.to.trim().toLowerCase();
    if (!isValidEmail(to)) throw new BadRequestException('Enter a valid recruiter email address.');

    const since24h = new Date(Date.now() - 24 * 3600 * 1000);
    const sentToday = await this.prisma.outreachMessage.count({
      where: { userId, channel: 'EMAIL', status: 'SENT', sentAt: { gte: since24h } },
    });
    if (sentToday >= this.dailyLimit()) {
      throw new ConflictException(
        `Daily outreach limit reached (${this.dailyLimit()} emails / 24h) to protect your Gmail reputation.`,
      );
    }
    if (!input.allowDuplicate) {
      const dup = await this.prisma.outreachMessage.findFirst({
        where: {
          userId,
          channel: 'EMAIL',
          status: 'SENT',
          recipientEmail: to,
          sentAt: { gte: new Date(Date.now() - 30 * 24 * 3600 * 1000) },
        },
        select: { sentAt: true },
      });
      if (dup) {
        throw new ConflictException(
          `You already emailed ${to} in the last 30 days. Confirm to send again.`,
        );
      }
    }

    let validResumeId: string | null = null;
    if (input.resumeId) {
      const owned = await this.prisma.resume.findFirst({
        where: { id: input.resumeId, userId },
        select: { id: true },
      });
      if (!owned) throw new BadRequestException('Invalid resumeId');
      validResumeId = owned.id;
    }

    const [{ attachment, warning }, fromName] = await Promise.all([
      this.loadAttachment(userId, input.attachResume, validResumeId ?? undefined),
      this.displayName(userId),
    ]);
    const base = {
      userId,
      channel: 'EMAIL' as const,
      recipientName: input.recipientName ?? null,
      recipientEmail: to,
      company: input.company ?? null,
      roleTitle: input.roleTitle ?? null,
      contextKind: input.contextKind ?? null,
      sourceUrl: input.sourceUrl ?? null,
      subject: input.subject,
      body: input.body,
      attachResume: Boolean(attachment),
      resumeId: validResumeId,
    };
    try {
      const sent = await this.gmail.send(userId, {
        to,
        subject: input.subject,
        text: input.body,
        fromName,
        attachment,
      });
      const row = await this.prisma.outreachMessage.create({
        data: { ...base, status: 'SENT', gmailMessageId: sent.messageId, sentAt: new Date() },
      });
      return { id: row.id, status: row.status, from: sent.from, attached: Boolean(attachment), warning };
    } catch (err) {
      await this.prisma.outreachMessage
        .create({
          data: { ...base, status: 'FAILED', error: err instanceof Error ? err.message.slice(0, 500) : 'Send failed' },
        })
        .catch(() => undefined);
      throw err;
    }
  }

  /** Sends the exact message to the user's own Gmail so they can inspect it before the real send. */
  async testSend(userId: string, input: z.infer<typeof testSendSchema>) {
    const st = await this.gmail.status(userId);
    if (!st.connected || !st.email) throw new BadRequestException('Connect Gmail first to send a test.');
    const [{ attachment, warning }, fromName] = await Promise.all([
      this.loadAttachment(userId, input.attachResume, input.resumeId),
      this.displayName(userId),
    ]);
    const sent = await this.gmail.send(userId, {
      to: st.email,
      subject: `[TEST] ${input.subject}`,
      text: input.body,
      fromName,
      attachment,
    });
    await this.prisma.outreachMessage.create({
      data: {
        userId,
        channel: 'EMAIL',
        status: 'TEST_SENT',
        recipientEmail: st.email,
        subject: input.subject,
        body: input.body,
        attachResume: Boolean(attachment),
        gmailMessageId: sent.messageId,
        sentAt: new Date(),
      },
    });
    return { sentTo: st.email, attached: Boolean(attachment), warning };
  }

  async logManual(userId: string, input: z.infer<typeof logSchema>) {
    const row = await this.prisma.outreachMessage.create({
      data: {
        userId,
        channel: input.channel,
        status: 'COPIED',
        recipientName: input.recipientName ?? null,
        recipientLinkedin: input.recipientLinkedin ?? null,
        company: input.company ?? null,
        roleTitle: input.roleTitle ?? null,
        sourceUrl: input.sourceUrl ?? null,
        contextKind: input.contextKind ?? null,
        body: input.body,
      },
    });
    return { id: row.id };
  }

  async history(userId: string, limit = 50) {
    const rows = await this.prisma.outreachMessage.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 200),
      select: {
        id: true,
        channel: true,
        status: true,
        recipientName: true,
        recipientEmail: true,
        recipientLinkedin: true,
        company: true,
        roleTitle: true,
        subject: true,
        body: true,
        error: true,
        sentAt: true,
        createdAt: true,
      },
    });
    const since24h = new Date(Date.now() - 24 * 3600 * 1000);
    const sentToday = await this.prisma.outreachMessage.count({
      where: { userId, channel: 'EMAIL', status: 'SENT', sentAt: { gte: since24h } },
    });
    return { items: rows, sentToday, dailyLimit: this.dailyLimit() };
  }

  async remove(userId: string, id: string) {
    const res = await this.prisma.outreachMessage.deleteMany({ where: { id, userId } });
    if (!res.count) throw new NotFoundException('Message not found');
    return { deleted: true };
  }
}

@ApiTags('Outreach')
@Controller('outreach')
export class OutreachController {
  constructor(
    private readonly outreach: OutreachService,
    private readonly gmail: GmailService,
  ) {}

  /** Public: Google redirects the browser here after consent. Trust comes from the signed `state`. */
  @Get('gmail/callback')
  async gmailCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
  ) {
    const web = (process.env.NEXT_PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const back = (q: string) => res.redirect(`${web}/outreach?${q}`);
    if (error || !code || !state) return back(`gmail=error&reason=${encodeURIComponent(error || 'missing_code')}`);
    try {
      const out = await this.gmail.handleCallback(code, state);
      return back(`gmail=connected&email=${encodeURIComponent(out.email)}`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'failed';
      return back(`gmail=error&reason=${encodeURIComponent(reason.slice(0, 200))}`);
    }
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('gmail/status')
  gmailStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.gmail.status(user.userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('gmail/auth-url')
  gmailAuthUrl(@CurrentUser() user: AuthenticatedUser) {
    return this.gmail.getAuthUrl(user.userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete('gmail')
  gmailDisconnect(@CurrentUser() user: AuthenticatedUser) {
    return this.gmail.disconnect(user.userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('templates')
  templates(@CurrentUser() user: AuthenticatedUser) {
    return this.outreach.listTemplates(user.userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('templates')
  saveTemplate(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(templateSchema)) body: z.infer<typeof templateSchema>) {
    return this.outreach.saveTemplate(user.userId, body);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete('templates/:id')
  deleteTemplate(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.outreach.deleteTemplate(user.userId, id);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  // Instant drafts cost no model call, so they have their own, larger allowance and never use up the AI one.
  @Throttle({
    default: {
      limit: (ctx) => (isInstantRequest(ctx) ? 90 : 20),
      ttl: 60_000,
      generateKey: (ctx, tracker, name) =>
        createHash('sha256').update(`outreach-generate-${isInstantRequest(ctx) ? 'instant' : 'ai'}-${name}-${tracker}`).digest('hex'),
    },
  })
  @Post('generate')
  generate(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(generateSchema)) body: GenerateInput) {
    return this.outreach.generate(user.userId, body);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('send')
  send(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(sendSchema)) body: SendInput) {
    return this.outreach.send(user.userId, body);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('test-send')
  testSend(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(testSendSchema)) body: z.infer<typeof testSendSchema>,
  ) {
    return this.outreach.testSend(user.userId, body);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('log')
  log(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(logSchema)) body: z.infer<typeof logSchema>) {
    return this.outreach.logManual(user.userId, body);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('history')
  history(@CurrentUser() user: AuthenticatedUser, @Query('limit') limit?: string) {
    return this.outreach.history(user.userId, Number(limit) || 50);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.outreach.remove(user.userId, id);
  }
}

@Module({
  imports: [AIModule, ProfilesModule],
  controllers: [OutreachController],
  providers: [GmailService, OutreachService],
  exports: [OutreachService, GmailService],
})
export class OutreachModule {}
