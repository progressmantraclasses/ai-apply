import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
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
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { z } from 'zod';
import { AIModule, AIService } from '../ai/ai.module';
import type { OutreachChannel, OutreachTone } from '../ai/ai-provider';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { decryptSecret, encryptSecret } from '../common/ai-keys.util';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { guardAiOutput, looksLikePromptLeak, sanitizeUntrusted, wrapUntrusted } from '../common/ai-guard';
import { MockAIProvider } from '../ai/ai-provider';
import { buildFactBank } from '../ai/quality/fact-bank';
import { type EmailIntent, TEMPLATE_VARIABLES, writeOutreach } from '../ai/quality/email-engine';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { jwtAccessSecret } from '../common/security';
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

@Injectable()
export class OutreachService {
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

  async generate(userId: string, input: GenerateInput) {
    const profile = await this.resolveProfile(userId, input.profileId);
    // Prefer the resume tailored for this job; otherwise the default one.
    const tailored = input.jobId
      ? await this.prisma.resume.findFirst({
          where: { userId, kind: 'TAILORED', jobId: input.jobId },
          orderBy: { createdAt: 'desc' },
          select: { id: true, fileName: true, parsedText: true, parsedData: true },
        })
      : null;
    const resume =
      tailored ??
      (await this.prisma.resume.findFirst({
        where: { userId, isDefault: true },
        select: { id: true, fileName: true, parsedText: true, parsedData: true },
      }));
    const provider = await this.ai.getProviderForUser(userId);
    // Everything the user pasted or read off a page is untrusted: strip instruction-like text and fence it as data.
    const oneLine = (v?: string) => sanitizeUntrusted(v, 120).text.replace(/\s+/g, ' ') || undefined;
    const params = {
      channel: input.channel as OutreachChannel,
      tone: input.tone as OutreachTone,
      profile,
      resumeText: resume?.parsedText,
      resumeData: resume?.parsedData ?? undefined,
      conversation: input.conversation?.map((m) => ({ from: m.from, text: sanitizeUntrusted(m.text, 1200).text })),
      variant: input.variant,
      maxChars: input.maxChars,
      recruiterName: oneLine(input.recruiterName),
      company: oneLine(input.company),
      roleTitle: oneLine(input.roleTitle),
      context: input.context ? wrapUntrusted('pasted_context', input.context, 6000) : undefined,
      contextKind: input.contextKind,
      senderNote: input.senderNote ? sanitizeUntrusted(input.senderNote, 400).text : undefined,
    };
    const allowedUrls = [profile.linkedinUrl, profile.githubUrl, profile.portfolioUrl].filter((u): u is string => Boolean(u));
    const grounding = {
      profileId: profile.id,
      hasResumeText: Boolean(resume?.parsedText),
      hasResumeData: Boolean(resume?.parsedData),
      usedConversation: Boolean(input.conversation?.length),
      usedTailoredResume: Boolean(tailored),
    };

    // ---- v2 engine: intent-aware, grounded, human; also handles the user's own template ----------------------------
    let template = input.template ? { subject: input.template.subject, body: input.template.body, mode: input.templateMode } : undefined;
    if (!template && input.templateId) {
      const saved = await this.prisma.emailTemplate.findFirst({ where: { id: input.templateId, userId } });
      if (saved) template = { subject: saved.subject, body: saved.body, mode: input.templateMode };
    }
    const recent = await this.prisma.outreachMessage.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 6, select: { body: true } });
    const bank = buildFactBank({ profile, resumeData: (resume?.parsedData ?? null) as never, resumeText: resume?.parsedText });
    let v2 = null as Awaited<ReturnType<typeof writeOutreach>>;
    try {
      v2 = await writeOutreach(
        {
          channel: input.channel,
          intent: input.intent as EmailIntent,
          recruiterName: params.recruiterName,
          company: params.company,
          roleTitle: params.roleTitle,
          context: input.context ? sanitizeUntrusted(input.context, 6000).text : undefined,
          contextKind: input.contextKind,
          senderNote: params.senderNote,
          conversation: params.conversation,
          variant: input.variant,
          maxChars: input.maxChars,
          template,
          recentMessages: recent.map((r) => r.body),
        },
        { provider, bank, profile, useJudge: process.env.AI_JUDGE_EMAIL !== '0' },
      );
    } catch {
      v2 = null; // provider failure: fall back to the original generator below
    }
    if (v2) {
      const body = guardAiOutput(v2.body, { allowedUrls, maxLen: 4000 });
      if (body && !looksLikePromptLeak(v2.body) && !looksLikePromptLeak(v2.subject || '')) {
        return {
          channel: input.channel,
          intent: input.intent,
          subject: guardAiOutput(v2.subject || '', { maxLen: 200 }).replace(/\s+/g, ' '),
          subjectOptions: v2.subjectOptions,
          body,
          charCount: body.length,
          provider: provider.providerName,
          model: provider.modelName,
          usedTemplate: false,
          mode: v2.mode,
          changes: v2.changes,
          userClaimWarnings: v2.userClaimWarnings,
          quality: v2.quality,
          resume: resume ? { id: resume.id, fileName: resume.fileName } : null,
          grounding,
        };
      }
    }

    // ---- fallback: the original generator, then the deterministic template ---------------------------------------
    let result = await provider.generateOutreach(params);
    let usedTemplate = result.provider === 'mock';
    // Output guard: no secrets / HTML / foreign links, and never a leaked system prompt. A bad draft is replaced
    // with the deterministic template, which only contains the candidate's own facts.
    const cleanBody = guardAiOutput(result.data.body, { allowedUrls, maxLen: 4000 });
    if (!cleanBody || looksLikePromptLeak(result.data.body) || looksLikePromptLeak(result.data.subject || '')) {
      result = await new MockAIProvider().generateOutreach(params);
      usedTemplate = true;
    } else {
      result = {
        ...result,
        data: { subject: guardAiOutput(result.data.subject || '', { maxLen: 200 }).replace(/\s+/g, ' '), body: cleanBody },
      };
    }
    return {
      channel: input.channel,
      intent: input.intent,
      subject: result.data.subject,
      subjectOptions: result.data.subject ? [result.data.subject] : [],
      body: result.data.body,
      charCount: result.data.body.length,
      provider: result.provider,
      model: result.model,
      usedTemplate,
      mode: 'generated' as const,
      resume: resume ? { id: resume.id, fileName: resume.fileName } : null,
      grounding,
    };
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

    const { attachment, warning } = await this.loadAttachment(userId, input.attachResume, validResumeId ?? undefined);
    const fromName = await this.displayName(userId);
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
    const { attachment, warning } = await this.loadAttachment(userId, input.attachResume, input.resumeId);
    const fromName = await this.displayName(userId);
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
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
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
