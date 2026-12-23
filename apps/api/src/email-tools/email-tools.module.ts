import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Logger,
  Module,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { lookup } from 'dns/promises';
import { createHash, randomBytes } from 'crypto';
import { hostname } from 'os';
import { z } from 'zod';
import {
  EMAIL_DOMAIN_SEARCH_UNITS,
  FREE_DAILY_EMAIL_CHECK_LIMIT,
  hasUnlimitedEmailToolsPlan,
} from '@applypilot/config';
import type {
  EmailDomainFoundDto,
  EmailDomainSearchResultDto,
  EmailToolsQuotaDto,
  EmailVerifyResultDto,
  PlanCode,
} from '@applypilot/shared-types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CacheService } from '../common/cache.module';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { isPrivateAddress, safeFetch } from '../common/security';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.module';
import {
  extractEmails,
  extractPeople,
  inferPattern,
  localFor,
  matchSiteEvidence,
  MAX_PAGES,
  MAX_PAGE_BYTES,
  type PatternId,
  type PersonName,
  robotsAllows,
  SCAN_PATHS,
} from './email-scrape';
import {
  applyVerdict,
  buildVerifyResult,
  checkGravatarExists,
  CONSUMER_PROVIDER_DOMAINS,
  emailApiConfigured,
  invalidSyntaxResult,
  isDisposableDomain,
  isRoleLocal,
  normalizeDomainInput,
  parseEmail,
  pickDefaultHeloHost,
  resolveDomainAuth,
  resolveMailHosts,
  smtpProbeDetailed,
  summarizeSmtpDiagnostic,
  verifyWithApi,
  type DomainAuthInfo,
  type MailHosts,
  type SmtpBlockReason,
  type SmtpDetailedResult,
  type SmtpOutcome,
} from './email-verify';

const verifySchema = z.object({ email: z.string().trim().min(1).max(254) });
const domainSchema = z.object({ domain: z.string().trim().min(3).max(300) });

const PROBE_CHUNK = 8;
/** How long a mail host that refused the TCP connection is skipped: the answer from this server will not change sooner. */
const UNREACHABLE_TTL_MS = 5 * 60_000;
const VERIFY_CACHE_SECONDS = 10 * 60;
const MAX_CANDIDATES = 24;
const MAX_WEBSITE_EMAILS = 25;
const COMMON_COMPANY_LOCALS = [
  'contact',
  'hr',
  'careers',
  'jobs',
  'talent',
  'recruiting',
  'recruitment',
  'hello',
  'info',
  'team',
  'support',
  'founders',
];
const USER_AGENT = 'ApplyJobsBot/1.0 (+email lookup; respects robots.txt)';

interface SiteSnapshot {
  origin: string | null;
  organization?: string;
  emails: Array<[string, string]>;
  people: PersonName[];
  pages: number;
}

interface ProbeResult {
  outcomes: Map<string, SmtpOutcome>;
  diagnostics: Map<string, { code: number | null; diagnostic: string | null; mailboxFull: boolean; blockReason: SmtpBlockReason }>;
  catchAll: boolean | null;
  available: boolean;
  policyAfterUserCheck: boolean;
  lastCode: number | null;
  lastDiagnostic: string | null;
  blockedReason: SmtpBlockReason;
  mxHost: string | null;
  controlProbe: {
    email: string;
    code: number | null;
    result: SmtpOutcome;
    diagnostic: string | null;
  } | null;
}

@Injectable()
export class EmailToolsService {
  private readonly logger = new Logger(EmailToolsService.name);
  /** MX host -> time until which it is skipped. Per process on purpose: it depends on this machine's network. */
  private readonly unreachable = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  /* ------------------------------------------------------------ quota */

  async getQuota(userId: string): Promise<EmailToolsQuotaDto> {
    const now = new Date();
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const [activeSub, agg] = await Promise.all([
      this.prisma.subscription.findFirst({
        where: { userId, status: 'ACTIVE', endsAt: { gt: now } },
        orderBy: { endsAt: 'desc' },
        select: { planCode: true },
      }),
      this.prisma.emailLookup.aggregate({
        where: { userId, createdAt: { gte: dayStart } },
        _sum: { units: true },
      }),
    ]);
    const planCode = (activeSub?.planCode ?? 'FREE') as PlanCode;
    const isUnlimited = hasUnlimitedEmailToolsPlan(planCode);
    const usedToday = agg._sum.units ?? 0;
    return {
      planCode,
      isUnlimited,
      usedToday,
      dailyLimit: isUnlimited ? null : FREE_DAILY_EMAIL_CHECK_LIMIT,
      remaining: isUnlimited ? null : Math.max(0, FREE_DAILY_EMAIL_CHECK_LIMIT - usedToday),
      upgradeRequired: !isUnlimited && usedToday >= FREE_DAILY_EMAIL_CHECK_LIMIT,
    };
  }

  private async assertQuota(userId: string, units: number): Promise<void> {
    const quota = await this.getQuota(userId);
    if (!quota.isUnlimited && quota.usedToday + units > FREE_DAILY_EMAIL_CHECK_LIMIT) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'EMAIL_TOOLS_DAILY_LIMIT_REACHED',
        message: `Daily limit of ${FREE_DAILY_EMAIL_CHECK_LIMIT} email checks reached (a domain search uses ${EMAIL_DOMAIN_SEARCH_UNITS}). Upgrade to Pro for unlimited checks.`,
        quota,
      });
    }
  }

  private async record(userId: string, kind: 'VERIFY' | 'DOMAIN', query: string, units: number, result: unknown): Promise<void> {
    try {
      await this.prisma.emailLookup.create({
        data: { userId, kind, query: query.slice(0, 300), units, result: result as Prisma.InputJsonValue },
      });
    } catch (err) {
      this.logger.warn(`Could not record email lookup: ${(err as Error).message}`);
    }
  }

  async history(userId: string) {
    return this.prisma.emailLookup.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, kind: true, query: true, units: true, result: true, createdAt: true },
    });
  }

  /* ------------------------------------------------------- shared steps */

  private probeEnabled(): boolean {
    return process.env.EMAIL_SMTP_PROBE_ENABLED !== 'false';
  }

  private getMailInfo(domain: string): Promise<MailHosts> {
    return this.cache.getOrSet(`emailtools:mx:${domain}`, 3600, async () => {
      try {
        return await resolveMailHosts(domain);
      } catch (err) {
        // Transient DNS failure: report "no info" rather than caching a false "no mail server".
        throw new BadRequestException(`DNS lookup failed for ${domain}: ${(err as Error).message}`);
      }
    });
  }

  private getDomainAuth(domain: string): Promise<DomainAuthInfo> {
    return this.cache.getOrSet(`emailtools:auth:${domain}`, 3600, () => resolveDomainAuth(domain));
  }

  private isUnreachable(host: string): boolean {
    const until = this.unreachable.get(host);
    if (!until) return false;
    if (until > Date.now()) return true;
    this.unreachable.delete(host);
    return false;
  }

  private noteReachability(host: string, results: SmtpDetailedResult[]): void {
    if (!results.length || !results.every((r) => r.unreachable)) return;
    if (this.unreachable.size > 1000) this.unreachable.clear();
    this.unreachable.set(host, Date.now() + UNREACHABLE_TTL_MS);
  }

  /** RCPT-probes `emails` (all at `domain`) plus one random address with multi-MX failover & policy diagnostics.
   *  Once the server is known to accept anything, only the first `mustProbe` addresses are still worth asking about. */
  private async probeAddresses(domain: string, mail: MailHosts, emails: string[], mustProbe = emails.length): Promise<ProbeResult> {
    const outcomes = new Map<string, SmtpOutcome>(emails.map((e) => [e, 'unknown']));
    const diagnostics = new Map<string, { code: number | null; diagnostic: string | null; mailboxFull: boolean; blockReason: SmtpBlockReason }>();
    const result: ProbeResult = {
      outcomes,
      diagnostics,
      catchAll: null,
      available: false,
      policyAfterUserCheck: false,
      lastCode: null,
      lastDiagnostic: null,
      blockedReason: null,
      mxHost: null,
      controlProbe: null,
    };
    if (!this.probeEnabled() || !mail.hasMail || !emails.length) return result;

    // Gather up to 3 public MX hosts in priority order for failover (skip private/loopback targets).
    const checked = await Promise.all(
      mail.hosts.slice(0, 3).map(async (h) => {
        try {
          const addrs = await lookup(h, { all: true });
          return addrs.length > 0 && !addrs.some((a) => isPrivateAddress(a.address)) ? h : null;
        } catch {
          return null; // try next MX
        }
      }),
    );
    const publicHosts = checked.filter((h): h is string => h !== null && !this.isUnreachable(h));
    if (!publicHosts.length) return result;

    // Never emit bare localhost.localdomain or a personal SMTP_USER; use EMAIL_PROBE_HELO_HOST or a clean domain FQDN.
    const helo = pickDefaultHeloHost(hostname(), process.env.EMAIL_PROBE_HELO_HOST);
    const from = process.env.EMAIL_PROBE_FROM?.trim() || `verify@${helo}`;
    const random = `zz${randomBytes(6).toString('hex')}@${domain}`;

    let chosenHost = publicHosts[0];
    for (let i = 0; i < emails.length; i += PROBE_CHUNK) {
      if (result.catchAll === true && i >= mustProbe) break;
      const chunk = emails.slice(i, i + PROBE_CHUNK);
      let res = await smtpProbeDetailed({
        host: chosenHost,
        helo,
        from,
        rcpts: [...chunk, random],
        timeoutMs: 9000,
      });
      this.noteReachability(chosenHost, res);

      // On the first chunk, fail over to backup MX hosts if primary timed out / greylisted (skip pointless retry on Spamhaus IP blocks).
      if (i === 0 && res.every((o) => o.outcome === 'unknown')) {
        const firstBlock = res.find((o) => o.blockReason)?.blockReason ?? null;
        if (firstBlock !== 'ip_policy') {
          for (const altHost of publicHosts.slice(1)) {
            const altRes = await smtpProbeDetailed({
              host: altHost,
              helo,
              from,
              rcpts: [...chunk, random],
              timeoutMs: 7500,
            });
            this.noteReachability(altHost, altRes);
            const altAnswered = altRes.some((o) => o.outcome !== 'unknown');
            const altHasDiag = altRes.some((o) => o.code > 0);
            if (altAnswered || (altHasDiag && !res.some((o) => o.code > 0))) {
              res = altRes;
              chosenHost = altHost;
              if (altAnswered) break;
            }
          }
        }
      }

      const randomEntry = res[res.length - 1];
      result.mxHost = chosenHost;
      if (i === 0 && randomEntry) {
        result.controlProbe = {
          email: random,
          code: randomEntry.code || null,
          result: randomEntry.outcome,
          diagnostic: summarizeSmtpDiagnostic(randomEntry.code, randomEntry.text),
        };
      }
      const serverCheckedUser =
        randomEntry.outcome === 'rejected' || randomEntry.outcome === 'accepted';
      const anyTargetDecided = chunk.some((_, idx) => res[idx].outcome === 'accepted' || res[idx].outcome === 'rejected');
      const diagEntry = res.find((o) => o.code > 0) ?? null;
      if (diagEntry) {
        result.lastCode = diagEntry.code;
        result.lastDiagnostic = summarizeSmtpDiagnostic(diagEntry.code, diagEntry.text);
        result.blockedReason = diagEntry.blockReason ?? result.blockedReason;
      }

      if (!serverCheckedUser && !anyTargetDecided && res.every((o) => o.outcome === 'unknown')) {
        chunk.forEach((e, idx) => {
          const entry = res[idx];
          diagnostics.set(e, {
            code: entry.code || null,
            diagnostic: summarizeSmtpDiagnostic(entry.code, entry.text),
            mailboxFull: false,
            blockReason: entry.blockReason ?? null,
          });
        });
        break;
      }

      result.available = true;
      if (randomEntry.outcome === 'accepted') result.catchAll = true;
      else if (randomEntry.outcome === 'rejected' && result.catchAll !== true) result.catchAll = false;

      chunk.forEach((e, idx) => {
        const entry = res[idx];
        diagnostics.set(e, {
          code: entry.code || null,
          diagnostic: summarizeSmtpDiagnostic(entry.code, entry.text),
          mailboxFull: Boolean(entry.mailboxFull),
          blockReason: entry.blockReason ?? null,
        });
        if (entry.outcome === 'accepted' || entry.outcome === 'rejected') {
          outcomes.set(e, entry.outcome);
        } else if (entry.policyRejected && randomEntry.outcome === 'rejected') {
          // Control check: the same SMTP session explicitly rejected random fake addresses with 5.1.1 user-unknown,
          // while this mailbox cleared user verification and only hit post-lookup IP policy (e.g. Zoho 5.7.1).
          outcomes.set(e, 'accepted');
          result.policyAfterUserCheck = true;
        } else {
          outcomes.set(e, 'unknown');
        }
      });
    }
    return result;
  }

  /* ----------------------------------------------------------- verify */

  async verifyEmail(raw: string): Promise<EmailVerifyResultDto> {
    const parsed = parseEmail(raw);
    if (!parsed) return invalidSyntaxResult(raw);
    const [mail, auth] = await Promise.all([this.getMailInfo(parsed.domain), this.getDomainAuth(parsed.domain)]);
    let smtp: SmtpOutcome | 'skipped' = 'skipped';
    let catchAll: boolean | null = null;
    let policyAfterUserCheck = false;
    let mailboxFull = false;
    let smtpCode: number | null = null;
    let smtpDiagnostic: string | null = null;
    let blockedReason: SmtpBlockReason = null;
    let mxHost: string | null = null;
    let controlProbe: ProbeResult['controlProbe'] = null;

    if (mail.hasMail && this.probeEnabled()) {
      const probe = await this.probeAddresses(parsed.domain, mail, [parsed.email]);
      smtp = probe.outcomes.get(parsed.email) ?? 'unknown';
      catchAll = probe.catchAll;
      policyAfterUserCheck = probe.policyAfterUserCheck;
      mxHost = probe.mxHost;
      controlProbe = probe.controlProbe;
      const diag = probe.diagnostics.get(parsed.email);
      mailboxFull = Boolean(diag?.mailboxFull);
      smtpCode = diag?.code ?? probe.lastCode;
      smtpDiagnostic = diag?.diagnostic ?? probe.lastDiagnostic;
      blockedReason = smtp === 'unknown' ? (diag?.blockReason ?? probe.blockedReason) : null;
    }

    const result = buildVerifyResult({
      parsed,
      mail,
      auth,
      smtp,
      catchAll,
      mailboxFull,
      smtpCode,
      smtpDiagnostic,
      blockedReason,
    });
    if (mxHost) result.mxHost = mxHost;
    if (controlProbe) result.controlProbe = controlProbe;

    if (policyAfterUserCheck && result.status === 'valid') {
      result.reasons = [
        'Mail server confirmed this mailbox exists (non-existent addresses on this server return 5.1.1 User does not exist).',
        ...result.reasons.filter((r) => r !== 'Mail server accepted this mailbox.'),
      ];
    }

    // Add concise SPF/DMARC domain-health signal to reasons when available.
    if (mail.hasMail && auth.spf === true && auth.dmarc === true) {
      result.reasons.push(`Domain mail authentication is configured (SPF + DMARC${auth.dmarcPolicy ? ` p=${auth.dmarcPolicy}` : ''}).`);
    }

    // Public company website evidence: check BOTH catch-all domains AND company domains where SMTP was blocked (e.g. Zoho/Outlook IP policy).
    const shouldCheckSiteEvidence =
      mail.hasMail &&
      !result.checks.disposable &&
      !result.suggestion &&
      !result.checks.freeProvider &&
      ((result.status === 'risky' && result.checks.catchAll && result.checks.smtp === 'accepted') ||
        result.checks.smtp === 'unknown');

    if (shouldCheckSiteEvidence) {
      try {
        const site = await this.siteSnapshot(parsed.domain);
        const ev = matchSiteEvidence(parsed.email, { emails: site.emails.map(([e]) => e), people: site.people });
        if (ev) {
          result.deliverable = 'likely';
          result.verdict =
            ev.kind === 'listed'
              ? result.checks.catchAll
                ? 'Very likely delivered: this exact address is published by the company, and its mail server accepts it.'
                : 'Very likely exists: this exact address is published on the company website and the domain has an active mail server.'
              : result.checks.catchAll
                ? "Likely delivered: the mail server accepts it and the address matches a team member listed on the company's website. The domain accepts every address (catch-all), so the mailbox itself cannot be confirmed directly."
                : "Likely real: the address matches a team member listed on the company's website, though direct SMTP probing was blocked.";
          result.evidence = [ev.detail];
          result.confidence = Math.max(result.confidence ?? 0, ev.kind === 'listed' ? 0.92 : 0.8);
        }
      } catch (err) {
        this.logger.warn(`Site evidence lookup failed for ${parsed.domain}: ${(err as Error).message}`);
      }
    }

    // Optional third-party / self-hosted Reacher verification when direct SMTP could not confirm the mailbox.
    const shouldCallApi =
      mail.hasMail &&
      emailApiConfigured() &&
      (result.status === 'unknown' ||
        (result.status === 'risky' && result.checks.smtp === 'unknown') ||
        (result.status === 'risky' && result.checks.catchAll && !result.evidence?.length));

    if (shouldCallApi) {
      const api = await verifyWithApi(parsed.email);
      if (api && api.status !== 'unknown') {
        result.status = api.status;
        result.verifiedBy = 'api';
        result.blockedReason = null;
        if (api.catchAll !== null) result.checks.catchAll = api.catchAll;
        result.confidence = api.status === 'valid' ? 0.98 : api.status === 'invalid' ? 0 : result.confidence;
        result.reasons = [api.detail, ...result.reasons.filter((r) => !/could not be confirmed|cannot be confirmed|blocked probing/.test(r))];
        applyVerdict(result);
      }
    }

    // Positive-only Gravatar check when still inconclusive (never treats a 404 as invalid).
    if (
      process.env.EMAIL_CHECK_GRAVATAR !== 'false' &&
      mail.hasMail &&
      !result.checks.disposable &&
      !result.suggestion &&
      result.verifiedBy === 'builtin' &&
      result.deliverable === 'unsure' &&
      result.checks.smtp === 'unknown'
    ) {
      const hasGravatar = await checkGravatarExists(parsed.email);
      if (hasGravatar) {
        result.deliverable = 'likely';
        result.confidence = Math.max(result.confidence ?? 0, 0.75);
        result.evidence = [...(result.evidence ?? []), 'A public Gravatar profile exists for this email address.'];
        result.verdict =
          'Likely real: a public Gravatar profile is linked to this address and its domain receives mail (direct SMTP probing was blocked).';
      }
    }

    return result;
  }

  async verify(userId: string, raw: string): Promise<EmailVerifyResultDto> {
    if (!parseEmail(raw)) return invalidSyntaxResult(raw); // pure syntax failure costs nothing
    const parsed = parseEmail(raw)!;
    // DNS answers are cached and shared, so look them up while the quota is being checked.
    void this.getMailInfo(parsed.domain).catch(() => undefined);
    void this.getDomainAuth(parsed.domain).catch(() => undefined);
    await this.assertQuota(userId, 1);
    // A repeat check within minutes reuses the answer instead of asking the mail server again. Inconclusive answers are not kept.
    const key = `emailtools:verify:${createHash('sha256').update(parsed.email).digest('hex')}`;
    const result = await this.cache.getOrSet(key, VERIFY_CACHE_SECONDS, () => this.verifyEmail(raw));
    if (result.checks.smtp !== 'accepted' && result.checks.smtp !== 'rejected' && result.verifiedBy !== 'api') await this.cache.del(key);
    await this.record(userId, 'VERIFY', result.email, 1, result);
    return result;
  }

  /* ---------------------------------------------------- domain search */

  private async readCapped(res: Response): Promise<string> {
    if (!res.body) return '';
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < MAX_PAGE_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.length;
    }
    await reader.cancel().catch(() => undefined);
    return Buffer.concat(chunks).toString('utf8');
  }

  /** Cached, JSON-safe snapshot of a company's public pages (emails + people), shared by verify and domain search. */
  private siteSnapshot(domain: string): Promise<SiteSnapshot> {
    return this.cache.getOrSet(`emailtools:site2:${domain}`, 3600, async () => {
      const s = await this.scrapeSite(domain);
      return { origin: s.origin, organization: s.organization, emails: [...s.emails.entries()], people: s.people, pages: s.pages };
    });
  }

  private async fetchHtml(url: string, timeoutMs = 8000): Promise<{ html: string; url: string } | null> {
    try {
      const res = await safeFetch(
        url,
        { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' }, signal: AbortSignal.timeout(timeoutMs) },
        { maxBytes: 5 * 1024 * 1024 },
      );
      if (!res.ok || !/html|xml/i.test(res.headers.get('content-type') || 'html')) return null;
      return { html: await this.readCapped(res), url: res.url || url };
    } catch {
      return null;
    }
  }

  private async fetchRobots(origin: string): Promise<string> {
    try {
      const res = await safeFetch(`${origin}/robots.txt`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5000) }, { maxBytes: 200_000 });
      return res.ok ? (await this.readCapped(res)).slice(0, 100_000) : '';
    } catch {
      return '';
    }
  }

  private async scrapeSite(domain: string): Promise<{
    origin: string | null;
    organization?: string;
    emails: Map<string, string>;
    people: PersonName[];
    pages: number;
  }> {
    const emails = new Map<string, string>();
    const people: PersonName[] = [];
    let origin: string | null = null;
    let organization: string | undefined;
    let pages = 0;
    let robots = '';

    for (const host of [domain, `www.${domain}`]) {
      const robotsRequest = this.fetchRobots(`https://${host}`);
      const home = await this.fetchHtml(`https://${host}/`);
      if (!home) continue;
      robots = await robotsRequest;
      origin = `https://${host}`;
      pages += 1;
      organization = home.html.match(/property=["']og:site_name["'][^>]*content=["']([^"']{1,80})["']/i)?.[1]
        ?? home.html.match(/<title[^>]*>([^<]{1,120})<\/title>/i)?.[1]?.split(/[|\-–—:]/)[0]?.trim();
      for (const e of extractEmails(home.html, domain)) if (!emails.has(e)) emails.set(e, home.url);
      people.push(...extractPeople(home.html));
      break;
    }
    if (!origin) return { origin, emails, people, pages };

    const paths = SCAN_PATHS.filter((p) => p !== '/' && robotsAllows(robots, p)).slice(0, MAX_PAGES - 1);
    // At most MAX_PAGES - 1 small pages, fetched together; a slow secondary page is not worth the full wait.
    for (const page of await Promise.all(paths.map((p) => this.fetchHtml(`${origin}${p}`, 5000)))) {
      if (!page) continue;
      pages += 1;
      for (const e of extractEmails(page.html, domain)) if (!emails.has(e)) emails.set(e, page.url);
      people.push(...extractPeople(page.html));
    }
    const seen = new Set<string>();
    const unique = people.filter((p) => {
      const k = `${p.first}.${p.last}`.toLowerCase();
      return seen.has(k) ? false : (seen.add(k), true);
    });
    return { origin, organization, emails, people: unique.slice(0, 15), pages };
  }

  async searchDomain(raw: string): Promise<{ result: EmailDomainSearchResultDto; units: number }> {
    const domain = normalizeDomainInput(raw);
    if (!domain) throw new BadRequestException('Enter a valid company domain, e.g. acme.com');
    if (CONSUMER_PROVIDER_DOMAINS.has(domain) || isDisposableDomain(domain)) {
      throw new BadRequestException('Enter a company domain (e.g. acme.com), not a free mail provider like Gmail or Yahoo.');
    }

    const notes: string[] = [];
    const mail = await this.getMailInfo(domain);
    if (!mail.hasMail) {
      return {
        units: 1,
        result: { domain, acceptAll: false, pagesScanned: 0, emails: [], notes: ['This domain has no mail server (no MX record), so it has no active email addresses.'] },
      };
    }

    const snapshot = await this.siteSnapshot(domain);
    const site = { ...snapshot, emails: new Map(snapshot.emails) };
    if (!site.origin) await this.cache.del(`emailtools:site2:${domain}`); // a failed fetch must not stick for an hour
    if (!site.origin) notes.push('The company website could not be fetched, so only the mail server was checked.');

    const websiteEmails = [...site.emails.keys()].slice(0, MAX_WEBSITE_EMAILS);
    const foundLocals = websiteEmails.map((e) => e.split('@')[0]);
    const pattern = inferPattern(foundLocals, site.people);

    const candidates: Array<{ email: string; name: string }> = [];
    const roleCandidates: string[] = [];
    const patternsToTry: PatternId[] = pattern ? [pattern] : ['first.last', 'first', 'flast'];
    for (const person of site.people) {
      for (const pid of patternsToTry) {
        const email = `${localFor(pid, person)}@${domain}`;
        if (!site.emails.has(email) && !candidates.some((c) => c.email === email) && /^[a-z0-9._]{2,}@/.test(email)) {
          candidates.push({ email, name: `${person.first} ${person.last}` });
        }
      }
    }
    candidates.splice(MAX_CANDIDATES);

    for (const local of COMMON_COMPANY_LOCALS) {
      const email = `${local}@${domain}`;
      if (!site.emails.has(email) && !candidates.some((c) => c.email === email)) {
        roleCandidates.push(email);
      }
    }

    const toProbe = [...websiteEmails, ...candidates.map((c) => c.email), ...roleCandidates];
    const probe = await this.probeAddresses(domain, mail, toProbe, websiteEmails.length);
    if (probe.catchAll) notes.push('This domain accepts mail for any address (catch-all), so guessed addresses cannot be confirmed.');
    if (!probe.available) {
      notes.push(
        this.probeEnabled()
          ? probe.blockedReason === 'ip_policy'
            ? `Mailbox probing was blocked by the mail server's IP policy (${probe.lastDiagnostic || 'Spamhaus / dynamic IP'}), so addresses are shown unverified. Set REACHER_API_URL or a verification API key for exact mailbox checks.`
            : "Mailbox probing is unavailable (the mail server or this host's network blocks SMTP port 25), so addresses are shown unverified."
          : 'Mailbox probing is disabled on this server, so addresses are shown unverified.',
      );
    }

    const found: EmailDomainFoundDto[] = [];
    let dropped = 0;
    for (const email of websiteEmails) {
      const parsed = parseEmail(email);
      if (!parsed) continue;
      const smtp = probe.available ? probe.outcomes.get(email) ?? 'unknown' : 'unknown';
      const status = buildVerifyResult({ parsed, mail, smtp, catchAll: probe.catchAll }).status;
      if (status === 'invalid') {
        dropped += 1;
        continue;
      }
      found.push({
        email,
        status,
        source: 'website',
        sourceUrl: site.emails.get(email),
        confidence: isRoleLocal(parsed.local) ? 0.95 : status === 'valid' ? 0.98 : status === 'risky' ? 0.7 : 0.6,
        ...(isRoleLocal(parsed.local) ? { name: 'Role inbox (95% likely real)' } : {}),
      });
    }
    if (dropped) notes.push(`${dropped} address(es) listed on the website were rejected by the mail server and hidden.`);

    if (probe.available && !probe.catchAll) {
      for (const c of candidates) {
        if (probe.outcomes.get(c.email) === 'accepted') {
          found.push({ email: c.email, status: 'valid', source: 'pattern', confidence: pattern ? 0.85 : 0.7, name: c.name });
        }
      }
      for (const roleEmail of roleCandidates) {
        if (probe.outcomes.get(roleEmail) === 'accepted') {
          found.push({
            email: roleEmail,
            status: 'valid',
            source: 'pattern',
            confidence: 0.95,
            name: 'Role inbox (95% likely real)',
          });
        }
      }
    } else if (probe.catchAll) {
      for (const roleEmail of roleCandidates.slice(0, 6)) {
        found.push({
          email: roleEmail,
          status: 'risky',
          source: 'pattern',
          confidence: 0.95,
          name: 'Role inbox on catch-all domain (95% likely real)',
        });
      }
    } else if (pattern && !probe.catchAll && candidates.length) {
      for (const c of candidates) {
        found.push({ email: c.email, status: 'unknown', source: 'pattern', confidence: 0.35, name: c.name });
      }
    }

    found.sort((a, b) => b.confidence - a.confidence);
    if (!found.length) notes.push('No public email addresses were found for this domain.');
    if (pattern) notes.push(`Naming pattern detected: ${pattern}@${domain}`);

    return {
      units: EMAIL_DOMAIN_SEARCH_UNITS,
      result: {
        domain,
        organization: site.organization,
        pattern: pattern ? `${pattern}@${domain}` : undefined,
        acceptAll: probe.catchAll === true,
        pagesScanned: site.pages,
        emails: found,
        notes,
      },
    };
  }

  async domainSearch(userId: string, raw: string): Promise<EmailDomainSearchResultDto> {
    const domain = normalizeDomainInput(raw);
    if (!domain) throw new BadRequestException('Enter a valid company domain, e.g. acme.com');
    await this.assertQuota(userId, EMAIL_DOMAIN_SEARCH_UNITS);
    const { result, units } = await this.searchDomain(raw);
    await this.record(userId, 'DOMAIN', result.domain, units, result);
    return result;
  }
}

@ApiTags('email-tools')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('email-tools')
export class EmailToolsController {
  constructor(private readonly service: EmailToolsService) {}

  @Get('quota')
  quota(@CurrentUser() user: AuthenticatedUser) {
    return this.service.getQuota(user.userId);
  }

  @Get('history')
  history(@CurrentUser() user: AuthenticatedUser) {
    return this.service.history(user.userId);
  }

  @Post('verify')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  verify(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(verifySchema)) body: z.infer<typeof verifySchema>) {
    return this.service.verify(user.userId, body.email);
  }

  @Post('domain-search')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  domainSearch(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(domainSchema)) body: z.infer<typeof domainSchema>) {
    return this.service.domainSearch(user.userId, body.domain);
  }
}

@Module({
  controllers: [EmailToolsController],
  providers: [EmailToolsService],
  exports: [EmailToolsService],
})
export class EmailToolsModule {}
