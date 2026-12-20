import {
  BadRequestException,
  Global,
  Injectable,
  Logger,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export type MailDeliveryDriver = 'SMTP' | 'RESEND' | 'CONSOLE_DEV';

export interface MailerStatus {
  configured: boolean;
  driver: MailDeliveryDriver;
  host: string | null;
  port: number | null;
  secure: boolean;
  userMasked: string | null;
  from: string;
}

function maskEmailOrUser(value?: string): string | null {
  const clean = (value || '').trim();
  if (!clean) return null;
  const at = clean.indexOf('@');
  if (at > 1) {
    return `${clean.slice(0, 2)}***${clean.slice(at)}`;
  }
  return `${clean.slice(0, 2)}***`;
}

function parseBooleanEnv(value?: string): boolean {
  const clean = (value || '').trim().toLowerCase();
  return clean === 'true' || clean === '1' || clean === 'yes';
}

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private cachedKey = '';
  private cachedTransporter: Transporter | null = null;

  private readSmtpConfig() {
    const host = (process.env.SMTP_HOST || '').trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const secure =
      process.env.SMTP_SECURE !== undefined && process.env.SMTP_SECURE.trim() !== ''
        ? parseBooleanEnv(process.env.SMTP_SECURE)
        : port === 465;
    const user = (process.env.SMTP_USER || '').trim();
    const pass = (process.env.SMTP_PASS || '').trim();
    const configuredFrom = (process.env.SMTP_FROM || process.env.MAIL_FROM || '').trim();
    const isLocalFrom = /@applypilot\.local\b/i.test(configuredFrom);
    const from =
      configuredFrom && !(isLocalFrom && user.includes('@'))
        ? configuredFrom
        : user.includes('@')
          ? `ApplyJobs <${user}>`
          : configuredFrom || 'ApplyJobs <noreply@applypilot.local>';
    const resendKey = (process.env.RESEND_API_KEY || '').trim();

    return { host, port, secure, user, pass, from, resendKey };
  }

  getStatus(): MailerStatus {
    const cfg = this.readSmtpConfig();
    if (cfg.host) {
      return {
        configured: true,
        driver: 'SMTP',
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        userMasked: maskEmailOrUser(cfg.user),
        from: cfg.from,
      };
    }
    if (cfg.resendKey) {
      return {
        configured: true,
        driver: 'RESEND',
        host: 'api.resend.com',
        port: 443,
        secure: true,
        userMasked: 'resend_api_key',
        from: cfg.from,
      };
    }
    return {
      configured: false,
      driver: 'CONSOLE_DEV',
      host: null,
      port: null,
      secure: false,
      userMasked: null,
      from: cfg.from,
    };
  }

  private getTransporter(): Transporter | null {
    const cfg = this.readSmtpConfig();
    if (!cfg.host) return null;

    const nextKey = `${cfg.host}|${cfg.port}|${cfg.secure}|${cfg.user}|${cfg.pass}`;
    if (this.cachedTransporter && this.cachedKey === nextKey) {
      return this.cachedTransporter;
    }

    this.cachedTransporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      ...(cfg.user && cfg.pass
        ? {
            auth: {
              user: cfg.user,
              pass: cfg.pass,
            },
          }
        : {}),
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
    this.cachedKey = nextKey;
    return this.cachedTransporter;
  }

  async verifySmtpConnection(): Promise<{ ok: boolean; driver: MailDeliveryDriver; details: string }> {
    const status = this.getStatus();
    if (status.driver === 'SMTP') {
      const transporter = this.getTransporter();
      if (!transporter) {
        throw new BadRequestException('SMTP transporter could not be initialized.');
      }
      try {
        await transporter.verify();
        return {
          ok: true,
          driver: 'SMTP',
          details: `Verified SMTP connection to ${status.host}:${status.port} (secure=${status.secure}).`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new ServiceUnavailableException(`SMTP verification failed (${status.host}:${status.port}): ${msg}`);
      }
    }

    if (status.driver === 'RESEND') {
      return {
        ok: true,
        driver: 'RESEND',
        details: 'Resend API key configured.',
      };
    }

    return {
      ok: false,
      driver: 'CONSOLE_DEV',
      details: 'SMTP is not configured yet. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in .env.',
    };
  }

  async sendMail(input: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<{ delivery: MailDeliveryDriver; messageId?: string }> {
    const cfg = this.readSmtpConfig();

    // 1. Primary: Real SMTP via Nodemailer
    if (cfg.host) {
      const transporter = this.getTransporter()!;
      try {
        const info = await transporter.sendMail({
          from: cfg.from,
          to: input.to,
          subject: input.subject,
          text: input.text,
          ...(input.html ? { html: input.html } : {}),
        });
        this.logger.log(`[SMTP SENT] to=${input.to} subject="${input.subject}" id=${info.messageId}`);
        return { delivery: 'SMTP', messageId: info.messageId };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(`SMTP sendMail failed for ${input.to}: ${msg}`);
        throw new ServiceUnavailableException(`Failed to send email via SMTP (${cfg.host}): ${msg}`);
      }
    }

    // 2. Secondary: Resend HTTP API
    if (cfg.resendKey) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: cfg.from,
            to: [input.to],
            subject: input.subject,
            text: input.text,
            ...(input.html ? { html: input.html } : {}),
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) {
          const body = await res.text();
          throw new Error(`Resend HTTP ${res.status}: ${body}`);
        }
        const data = (await res.json()) as { id?: string };
        return { delivery: 'RESEND', messageId: data.id };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(`Resend email delivery failed for ${input.to}: ${msg}`);
        throw new ServiceUnavailableException(`Failed to send email via Resend: ${msg}`);
      }
    }

    // 3. Development fallback when no mail server is configured
    if (process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Email delivery is not configured on the server. Set SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS.',
      );
    }

    this.logger.log(`[CONSOLE_DEV MAIL] to=${input.to} | ${input.subject} -> ${input.text}`);
    return { delivery: 'CONSOLE_DEV' };
  }

  private async sendOtpEmail(input: {
    to: string;
    otp: string;
    title: string;
    subject: string;
    introText: string;
    introHtml: string;
  }): Promise<{ delivery: MailDeliveryDriver; messageId?: string }> {
    const text = [
      `Your ApplyJobs verification code is: ${input.otp}`,
      '',
      input.introText,
      'This code expires in 10 minutes. Do not share it with anyone.',
    ].join('\n');

    const esc = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;background:#ffffff;color:#111827;">
        <div style="font-size:18px;font-weight:700;margin-bottom:8px;">${esc(input.title)}</div>
        <p style="font-size:14px;color:#4b5563;margin:0 0 16px;">${input.introHtml}</p>
        <div style="font-size:28px;font-weight:700;letter-spacing:8px;text-align:center;padding:16px;background:#f3f4f6;border-radius:8px;color:#111827;margin:0 0 16px;">
          ${esc(input.otp)}
        </div>
        <p style="font-size:12px;color:#6b7280;margin:0;">
          Valid for 10 minutes. If you did not request this code, you can safely ignore this email.
        </p>
      </div>
    `;

    return this.sendMail({ to: input.to, subject: input.subject, text, html });
  }

  async sendRecruiterOtpEmail(input: {
    to: string;
    otp: string;
    companyDomain: string;
    purpose: 'login' | 'register';
  }): Promise<{ delivery: MailDeliveryDriver; messageId?: string }> {
    const actionLabel =
      input.purpose === 'register' ? 'create your recruiter profile' : 'sign in to your recruiter portal';
    return this.sendOtpEmail({
      to: input.to,
      otp: input.otp,
      title: 'ApplyJobs Recruiter Verification',
      subject: `ApplyJobs Recruiter Verification Code: ${input.otp}`,
      introText: `Use this 6-digit OTP to ${actionLabel} for @${input.companyDomain}.`,
      introHtml: `Use this 6-digit OTP to ${actionLabel} for <strong>@${input.companyDomain.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</strong>:`,
    });
  }

  async sendCandidateOtpEmail(input: {
    to: string;
    otp: string;
    purpose: 'login' | 'register' | 'auto';
  }): Promise<{ delivery: MailDeliveryDriver; messageId?: string }> {
    const actionLabel =
      input.purpose === 'register'
        ? 'create your ApplyJobs account'
        : input.purpose === 'login'
          ? 'sign in to ApplyJobs'
          : 'verify and access your ApplyJobs workspace';
    return this.sendOtpEmail({
      to: input.to,
      otp: input.otp,
      title: 'ApplyJobs Sign-In Code',
      subject: `Your ApplyJobs Login OTP: ${input.otp}`,
      introText: `Use this 6-digit OTP to ${actionLabel}.`,
      introHtml: `Use this 6-digit OTP to ${actionLabel}:`,
    });
  }

  async sendPasswordResetEmail(input: {
    to: string;
    resetToken: string;
  }): Promise<{ delivery: MailDeliveryDriver; messageId?: string }> {
    const webUrl = (process.env.NEXT_PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const resetUrl = `${webUrl}/?resetToken=${encodeURIComponent(input.resetToken)}`;
    const subject = 'ApplyJobs Password Reset Request';
    const text = [
      'A password reset was requested for your ApplyJobs account.',
      `Reset token: ${input.resetToken}`,
      `Reset link: ${resetUrl}`,
      'Valid for 1 hour.',
    ].join('\n');
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
        <h2 style="margin:0 0 12px;font-size:18px;">Reset your ApplyJobs password</h2>
        <p style="font-size:14px;color:#4b5563;">Use the reset link or token below within 1 hour:</p>
        <p style="margin:16px 0;">
          <a href="${resetUrl}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">Reset Password</a>
        </p>
        <p style="font-size:12px;color:#6b7280;word-break:break-all;">Token: ${input.resetToken}</p>
      </div>
    `;
    return this.sendMail({ to: input.to, subject, text, html });
  }
}

@Global()
@Module({
  providers: [MailerService],
  exports: [MailerService],
})
export class MailerModule {}
