import { connect, type Socket } from 'net';
import { connect as tlsConnect } from 'tls';
import { resolve4, resolve6, resolveMx } from 'dns/promises';
import type { EmailVerifyChecks, EmailVerifyResultDto, EmailVerifyStatus } from '@applypilot/shared-types';

/* ------------------------------------------------------------------ lists */

/** Consumer mailbox providers: real, but they block SMTP probing, so the built-in probe is skipped for them. */
export const CONSUMER_PROVIDER_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com',
  'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com',
  'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'mail.com', 'zoho.com', 'yandex.com', 'rediffmail.com',
]);

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com', 'sharklasers.com',
  'grr.la', 'spam4.me', '10minutemail.com', '10minutemail.net', '20minutemail.com', 'tempmail.com', 'temp-mail.org',
  'temp-mail.io', 'tempmail.net', 'tempail.com', 'throwawaymail.com', 'trashmail.com', 'trashmail.net', 'yopmail.com',
  'yopmail.net', 'yopmail.fr', 'getnada.com', 'nada.email', 'dispostable.com', 'maildrop.cc', 'mailnesia.com',
  'mintemail.com', 'mohmal.com', 'emailondeck.com', 'fakeinbox.com', 'fakemail.net', 'fakemailgenerator.com',
  'mytemp.email', 'mailcatch.com', 'mailtemp.net', 'spamgourmet.com', 'tmpmail.org', 'tmpmail.net', 'burnermail.io',
  'discard.email', 'discardmail.com', 'inboxkitten.com', 'moakt.com', 'tempinbox.com', 'tempr.email', 'harakirimail.com',
  'jetable.org', 'mailforspam.com', 'mailsac.com', 'mvrht.net', 'owlymail.com', 'spambox.us', 'trbvm.com', 'getairmail.com',
  'emailfake.com', 'crazymailing.com', 'luxusmail.org', 'tempmailo.com', 'tempmailaddress.com', 'dropmail.me',
]);

const ROLE_LOCALS = new Set([
  'admin', 'administrator', 'info', 'contact', 'hello', 'hi', 'support', 'help', 'sales', 'team', 'office', 'mail', 'email',
  'careers', 'career', 'jobs', 'job', 'hr', 'recruiting', 'recruitment', 'talent', 'press', 'media', 'marketing', 'billing',
  'accounts', 'accounting', 'finance', 'legal', 'privacy', 'security', 'abuse', 'postmaster', 'webmaster', 'hostmaster',
  'noreply', 'no-reply', 'donotreply', 'do-not-reply', 'enquiries', 'enquiry', 'inquiries', 'feedback', 'partners',
  'partnerships', 'founders', 'investors', 'ir', 'service', 'services', 'general', 'staff', 'people', 'newsletter', 'hey',
]);

const POPULAR_DOMAINS = [
  'gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'live.com', 'aol.com', 'proton.me',
  'protonmail.com', 'rediffmail.com', 'yahoo.co.in', 'ymail.com',
];

/* ------------------------------------------------------------ pure helpers */

const LOCAL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/i;

export interface ParsedEmail {
  email: string;
  local: string;
  domain: string;
}

/** Strict syntax check (RFC-ish): returns the normalized parts, or null. Internationalized domains are punycoded. */
export function parseEmail(raw: string): ParsedEmail | null {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value || value.length > 254 || /[\s,;<>()[\]\\"]/.test(value)) return null;
  const at = value.lastIndexOf('@');
  if (at < 1 || at === value.length - 1 || value.indexOf('@') !== at) return null;
  const local = value.slice(0, at);
  let domain = value.slice(at + 1);
  if (local.length > 64 || !LOCAL_RE.test(local)) return null;
  const ascii = toAsciiDomain(domain);
  if (!ascii) return null;
  domain = ascii;
  return { email: `${local}@${domain}`, local, domain };
}

export function toAsciiDomain(domain: string): string | null {
  let d = domain.trim().toLowerCase().replace(/\.$/, '');
  try {
    d = new URL(`http://${d}`).hostname; // punycode via WHATWG URL
  } catch {
    return null;
  }
  const labels = d.split('.');
  if (labels.length < 2 || d.length > 253) return null;
  if (!labels.every((l) => LABEL_RE.test(l))) return null;
  if (!/^[a-z]{2,}$|^xn--[a-z0-9-]+$/i.test(labels[labels.length - 1])) return null;
  return d;
}

/** Accepts "https://www.Example.com/about", "example.com" or "a@example.com"; returns the bare registrable-ish host. */
export function normalizeDomainInput(raw: string): string | null {
  let value = String(raw ?? '').trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  if (value.includes('@')) value = value.slice(value.lastIndexOf('@') + 1);
  value = value.split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, '');
  return toAsciiDomain(value);
}

export function isDisposableDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  if (DISPOSABLE_DOMAINS.has(d)) return true;
  const parts = d.split('.');
  return parts.length > 2 && DISPOSABLE_DOMAINS.has(parts.slice(-2).join('.'));
}

export function isRoleLocal(local: string): boolean {
  return ROLE_LOCALS.has(local.toLowerCase());
}

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** "user@gmial.com" -> "user@gmail.com" when the domain is a near-miss of a popular one. */
export function suggestEmailFix(parsed: ParsedEmail): string | undefined {
  if (POPULAR_DOMAINS.includes(parsed.domain)) return undefined;
  let best: { d: string; dist: number } | null = null;
  for (const d of POPULAR_DOMAINS) {
    const dist = levenshtein(parsed.domain, d);
    if (dist <= 2 && (!best || dist < best.dist)) best = { d, dist };
  }
  return best ? `${parsed.local}@${best.d}` : undefined;
}

export function detectProvider(domain: string, hosts: string[]): string | null {
  const joined = hosts.join(' ').toLowerCase();
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'Gmail';
  if (/google\.com|googlemail\.com/.test(joined)) return 'Google Workspace';
  if (/outlook\.com|protection\.outlook|hotmail/.test(joined)) return 'Microsoft 365 / Outlook';
  if (/zoho\.(com|in|eu)/.test(joined)) return 'Zoho Mail';
  if (/protonmail|proton\.ch/.test(joined)) return 'Proton Mail';
  if (/yahoodns|yahoo\.com/.test(joined)) return 'Yahoo Mail';
  if (/icloud|apple\.com/.test(joined)) return 'iCloud';
  if (/mimecast/.test(joined)) return 'Mimecast';
  if (/pphosted|proofpoint/.test(joined)) return 'Proofpoint';
  if (/secureserver\.net/.test(joined)) return 'GoDaddy';
  if (/mailgun|sendgrid|amazonaws|improvmx|forwardemail/.test(joined)) return 'Forwarding / relay';
  return null;
}

/* -------------------------------------------------------------------- DNS */

export interface MailHosts {
  hasMail: boolean;
  hosts: string[];
}

/** MX lookup with the RFC 5321 fallback to the A/AAAA record. A null MX ("." exchange) means "no mail". */
export async function resolveMailHosts(domain: string): Promise<MailHosts> {
  try {
    const mx = await resolveMx(domain);
    const real = mx.filter((m) => m.exchange && m.exchange !== '.');
    if (real.length) return { hasMail: true, hosts: real.sort((a, b) => a.priority - b.priority).map((m) => m.exchange.toLowerCase()) };
    if (mx.length) return { hasMail: false, hosts: [] }; // explicit null MX
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code && !['ENODATA', 'ENOTFOUND', 'ENODOMAIN'].includes(code)) throw err;
  }
  try {
    const a = await resolve4(domain).catch(() => [] as string[]);
    const aaaa = a.length ? [] : await resolve6(domain).catch(() => [] as string[]);
    if (a.length || aaaa.length) return { hasMail: true, hosts: [domain] };
  } catch {
    /* fall through */
  }
  return { hasMail: false, hosts: [] };
}

/* ------------------------------------------------------------------- SMTP */

export type SmtpOutcome = 'accepted' | 'rejected' | 'unknown';

interface SmtpReply {
  code: number;
  text: string;
}

const POLICY_WORDS = /block|spam|denied|policy|rbl|spamhaus|blacklist|blocklist|reputation|greylist|not allowed|ip |relay|banned|abuse|too many|rate/i;

export function classifySmtpReply(reply: SmtpReply): SmtpOutcome {
  if (reply.code === 250 || reply.code === 251) return 'accepted';
  if ([550, 551, 553, 554].includes(reply.code) && !POLICY_WORDS.test(reply.text)) return 'rejected';
  if (reply.code === 552) return 'accepted'; // mailbox exists but is full
  return 'unknown';
}

export interface SmtpDetailedResult {
  outcome: SmtpOutcome;
  policyRejected: boolean;
  code: number;
  text: string;
}

export function isPolicyRejection(reply: SmtpReply): boolean {
  return [550, 551, 553, 554].includes(reply.code) && POLICY_WORDS.test(reply.text);
}

class SmtpClient {
  private buf = '';
  private lines: string[] = [];
  private replies: SmtpReply[] = [];
  private waiter: { resolve: (r: SmtpReply) => void; reject: (e: Error) => void } | null = null;
  private error: Error | null = null;
  private readonly onData = (chunk: string) => {
    this.buf += chunk;
    if (this.buf.length > 64 * 1024) return this.fail(new Error('response too large'));
    this.parse();
  };
  private readonly onError = (e: Error) => this.fail(e);
  private readonly onTimeout = () => this.fail(new Error('timeout'));
  private readonly onClose = () => this.fail(new Error('closed'));

  constructor(readonly socket: Socket) {
    socket.setEncoding('utf8');
    socket.on('data', this.onData);
    socket.on('error', this.onError);
    socket.on('timeout', this.onTimeout);
    socket.on('close', this.onClose);
  }

  detach(): Socket {
    this.socket.off('data', this.onData);
    this.socket.off('error', this.onError);
    this.socket.off('timeout', this.onTimeout);
    this.socket.off('close', this.onClose);
    return this.socket;
  }

  private fail(e: Error): void {
    this.error = this.error ?? e;
    const w = this.waiter;
    this.waiter = null;
    w?.reject(this.error);
    if (!this.socket.destroyed) this.socket.destroy();
  }

  private parse(): void {
    let idx: number;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).replace(/\r$/, '');
      this.buf = this.buf.slice(idx + 1);
      this.lines.push(line);
      if (/^\d{3}( |$)/.test(line)) {
        const reply = { code: Number(line.slice(0, 3)), text: this.lines.join('\n') };
        this.lines = [];
        const w = this.waiter;
        if (w) {
          this.waiter = null;
          w.resolve(reply);
        } else this.replies.push(reply);
      }
    }
  }

  read(): Promise<SmtpReply> {
    const queued = this.replies.shift();
    if (queued) return Promise.resolve(queued);
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  async cmd(line: string): Promise<SmtpReply> {
    if (/[\r\n]/.test(line)) throw new Error('invalid SMTP command');
    this.socket.write(`${line}\r\n`);
    return this.read();
  }
}

export interface SmtpProbeOptions {
  host: string;
  port?: number;
  helo: string;
  from: string;
  rcpts: string[];
  timeoutMs?: number;
  starttls?: boolean;
}

/**
 * One SMTP session with opportunistic STARTTLS: EHLO, STARTTLS (if offered), MAIL FROM, then RCPT TO per recipient
 * (no DATA is ever sent, so nothing is delivered). Returns detailed outcomes including whether a 5xx was policy-based.
 */
export async function smtpProbeDetailed(opts: SmtpProbeOptions): Promise<SmtpDetailedResult[]> {
  const timeoutMs = opts.timeoutMs ?? 8500;
  const rawSocket = connect({ host: opts.host, port: opts.port ?? 25 });
  rawSocket.setTimeout(timeoutMs);
  let client = new SmtpClient(rawSocket);
  const results: SmtpDetailedResult[] = [];
  try {
    const greeting = await client.read();
    if (greeting.code !== 220) {
      return opts.rcpts.map(() => ({ outcome: 'unknown', policyRejected: false, code: greeting.code, text: greeting.text }));
    }
    let hello = await client.cmd(`EHLO ${opts.helo}`);
    if (hello.code >= 400) hello = await client.cmd(`HELO ${opts.helo}`);
    if (hello.code !== 250) {
      return opts.rcpts.map(() => ({ outcome: 'unknown', policyRejected: false, code: hello.code, text: hello.text }));
    }

    if (opts.starttls !== false && /\bSTARTTLS\b/i.test(hello.text)) {
      const tlsReply = await client.cmd('STARTTLS');
      if (tlsReply.code === 220) {
        const underlying = client.detach();
        const tlsSocket = await new Promise<Socket>((resolve, reject) => {
          const ts = tlsConnect(
            { socket: underlying, servername: opts.host, rejectUnauthorized: false },
            () => resolve(ts),
          );
          ts.once('error', reject);
          ts.once('timeout', () => reject(new Error('tls timeout')));
        });
        tlsSocket.setTimeout(timeoutMs);
        client = new SmtpClient(tlsSocket);
        hello = await client.cmd(`EHLO ${opts.helo}`);
        if (hello.code !== 250) {
          return opts.rcpts.map(() => ({ outcome: 'unknown', policyRejected: false, code: hello.code, text: hello.text }));
        }
      }
    }

    const mailFrom = await client.cmd(`MAIL FROM:<${opts.from}>`);
    if (mailFrom.code !== 250) {
      return opts.rcpts.map(() => ({ outcome: 'unknown', policyRejected: false, code: mailFrom.code, text: mailFrom.text }));
    }
    for (const rcpt of opts.rcpts) {
      const reply = await client.cmd(`RCPT TO:<${rcpt}>`);
      results.push({
        outcome: classifySmtpReply(reply),
        policyRejected: isPolicyRejection(reply),
        code: reply.code,
        text: reply.text,
      });
    }
    await client.cmd('QUIT').catch(() => undefined);
  } catch {
    /* timeout / reset / blocked port 25: fill the rest with unknown */
  } finally {
    client.socket.destroy();
  }
  while (results.length < opts.rcpts.length) {
    results.push({ outcome: 'unknown', policyRejected: false, code: 0, text: '' });
  }
  return results;
}

/**
 * One SMTP session: EHLO, MAIL FROM, then RCPT TO per recipient (no DATA is ever sent, so nothing is delivered).
 * Returns one outcome per recipient; any network/protocol problem yields "unknown", never a false "accepted".
 */
export async function smtpProbe(opts: SmtpProbeOptions): Promise<SmtpOutcome[]> {
  const details = await smtpProbeDetailed(opts);
  return details.map((d) => d.outcome);
}

/* ------------------------------------------------------- result assembly */

export interface VerifyContext {
  parsed: ParsedEmail;
  mail: MailHosts | null;
  smtp: SmtpOutcome | 'skipped';
  catchAll: boolean | null;
}

/** Maps the detailed status to the simple end-user answer. Only a mail-server confirmation counts as "yes". */
export function applyVerdict<T extends Pick<EmailVerifyResultDto, 'status' | 'checks'>>(
  result: T,
): T & Pick<EmailVerifyResultDto, 'deliverable' | 'verdict'> {
  const map = {
    valid: { deliverable: 'yes', verdict: 'Yes, an email sent to this address will be delivered.' },
    invalid: { deliverable: 'no', verdict: 'No, an email sent to this address will bounce.' },
    risky: { deliverable: 'unsure', verdict: 'Not sure: the server accepts mail, but this exact mailbox cannot be confirmed.' },
    unknown: { deliverable: 'unsure', verdict: 'Not sure: the mail server would not confirm whether this mailbox exists.' },
  } as const;
  const picked: { deliverable: EmailVerifyResultDto['deliverable']; verdict: string } = { ...map[result.status] };
  if (result.status === 'risky' && result.checks.catchAll && result.checks.smtp === 'accepted' && !result.checks.disposable) {
    picked.verdict =
      "The mail server will accept this email, so it will not bounce. But this domain accepts every address (catch-all), so we cannot confirm this person's own mailbox exists. It may land in a shared catch-all inbox.";
  }
  return Object.assign(result, picked);
}

export function buildVerifyResult(ctx: VerifyContext): EmailVerifyResultDto {
  const { parsed } = ctx;
  const freeProvider = CONSUMER_PROVIDER_DOMAINS.has(parsed.domain);
  const disposable = isDisposableDomain(parsed.domain);
  const roleBased = isRoleLocal(parsed.local);
  const suggestion = suggestEmailFix(parsed);
  const checks: EmailVerifyChecks = {
    syntax: true,
    mx: ctx.mail ? ctx.mail.hasMail : null,
    disposable,
    roleBased,
    freeProvider,
    catchAll: ctx.catchAll,
    smtp: ctx.smtp,
  };
  let reasons: string[] = [];
  let status: EmailVerifyStatus;

  if (ctx.mail && !ctx.mail.hasMail) {
    status = 'invalid';
    reasons.push('Domain has no mail server (no MX record), so it cannot receive email.');
  } else if (ctx.smtp === 'rejected') {
    status = 'invalid';
    reasons.push('The mail server says this mailbox does not exist.');
  } else if (ctx.smtp === 'accepted') {
    if (ctx.catchAll) {
      status = 'risky';
      reasons.push('Domain accepts mail for any address (catch-all), so this mailbox cannot be confirmed.');
    } else {
      status = 'valid';
      reasons.push('Mail server accepted this mailbox.');
    }
  } else {
    status = 'unknown';
    reasons.push(
      freeProvider
        ? 'Domain is real and receives mail, but this provider blocks mailbox probing, so the exact address cannot be confirmed.'
        : 'Domain receives mail, but the mailbox could not be confirmed (server blocked or did not answer the probe).',
    );
  }

  if (disposable) {
    if (status !== 'invalid') status = 'risky';
    reasons.push('Disposable / temporary email domain.');
  }
  if (roleBased) {
    if (status === 'unknown' && ctx.mail?.hasMail && !disposable && !freeProvider) {
      status = 'risky';
      reasons = [
        'Role-based company address on a valid mail server (~95% real on company domains; direct probe was blocked or inconclusive).',
        ...reasons.filter((r) => !/could not be confirmed/.test(r)),
      ];
    } else {
      reasons.push('Role-based address (shared company inbox — ~95% likely real when valid).');
    }
  }
  if (suggestion) {
    if (status === 'valid' || status === 'unknown') status = 'risky';
    reasons.push(`Possible typo: did you mean ${suggestion}?`);
  }

  let confidence: number;
  if (status === 'invalid') {
    confidence = 0;
  } else if (roleBased && ctx.mail?.hasMail && !disposable && !freeProvider) {
    confidence = 0.95;
  } else if (status === 'valid') {
    confidence = 0.98;
  } else if (status === 'risky') {
    confidence = ctx.catchAll ? 0.6 : 0.5;
  } else {
    confidence = 0.4;
  }

  return applyVerdict({
    email: parsed.email,
    status,
    reasons,
    checks,
    provider: ctx.mail ? detectProvider(parsed.domain, ctx.mail.hosts) : null,
    confidence,
    ...(suggestion ? { suggestion } : {}),
    verifiedBy: 'builtin' as const,
  });
}

export function invalidSyntaxResult(raw: string): EmailVerifyResultDto {
  return applyVerdict({
    email: String(raw ?? '').trim(),
    status: 'invalid' as const,
    reasons: ['Not a valid email address format.'],
    checks: { syntax: false, mx: null, disposable: false, roleBased: false, freeProvider: false, catchAll: null, smtp: 'skipped' as const },
    provider: null,
    confidence: 0,
    verifiedBy: 'builtin' as const,
  });
}

/* ------------------------------------------------- optional third-party API */

export function emailApiConfigured(): boolean {
  return Boolean(process.env.ZEROBOUNCE_API_KEY || process.env.ABSTRACT_EMAIL_API_KEY);
}

/**
 * Optional deliverability API (ZeroBounce or Abstract) used when the built-in probe is inconclusive, e.g. Gmail.
 * Returns null when no key is set or the call fails, in which case the built-in result stands.
 */
export async function verifyWithApi(
  email: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: EmailVerifyStatus; catchAll: boolean | null; detail: string } | null> {
  try {
    if (process.env.ZEROBOUNCE_API_KEY) {
      const url = new URL('https://api.zerobounce.net/v2/validate');
      url.searchParams.set('api_key', process.env.ZEROBOUNCE_API_KEY);
      url.searchParams.set('email', email);
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return null;
      const data = (await res.json()) as { status?: string; sub_status?: string };
      const s = String(data.status || '').toLowerCase();
      const map: Record<string, EmailVerifyStatus> = {
        valid: 'valid', invalid: 'invalid', 'catch-all': 'risky', unknown: 'unknown', spamtrap: 'invalid', abuse: 'risky', do_not_mail: 'invalid',
      };
      if (!map[s]) return null;
      return { status: map[s], catchAll: s === 'catch-all', detail: `ZeroBounce: ${s}${data.sub_status ? ` (${data.sub_status})` : ''}` };
    }
    if (process.env.ABSTRACT_EMAIL_API_KEY) {
      const url = new URL('https://emailvalidation.abstractapi.com/v1/');
      url.searchParams.set('api_key', process.env.ABSTRACT_EMAIL_API_KEY);
      url.searchParams.set('email', email);
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return null;
      const data = (await res.json()) as { deliverability?: string; is_catchall_email?: { value?: boolean | null } };
      const d = String(data.deliverability || '').toUpperCase();
      const catchAll = data.is_catchall_email?.value ?? null;
      if (d === 'DELIVERABLE') return { status: catchAll ? 'risky' : 'valid', catchAll, detail: 'Abstract: deliverable' };
      if (d === 'UNDELIVERABLE') return { status: 'invalid', catchAll, detail: 'Abstract: undeliverable' };
      if (d === 'RISKY') return { status: 'risky', catchAll, detail: 'Abstract: risky' };
      return { status: 'unknown', catchAll, detail: 'Abstract: unknown' };
    }
  } catch {
    return null;
  }
  return null;
}
