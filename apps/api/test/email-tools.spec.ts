import { createServer, type Server } from 'net';
import { ForbiddenException } from '@nestjs/common';

jest.mock('dns/promises', () => ({
  resolveMx: jest.fn(),
  resolve4: jest.fn(),
  resolve6: jest.fn(),
  lookup: jest.fn(),
}));

import * as dns from 'dns/promises';
import {
  buildVerifyResult,
  classifySmtpReply,
  isDisposableDomain,
  normalizeDomainInput,
  parseEmail,
  resolveMailHosts,
  smtpProbe,
  suggestEmailFix,
} from '../src/email-tools/email-verify';
import { extractEmails, extractPeople, inferPattern, localFor, matchSiteEvidence, robotsAllows } from '../src/email-tools/email-scrape';
import { EmailToolsService } from '../src/email-tools/email-tools.module';

const mx = dns.resolveMx as jest.Mock;
const a4 = dns.resolve4 as jest.Mock;
const a6 = dns.resolve6 as jest.Mock;

describe('parseEmail', () => {
  it.each(['a@b.co', 'first.last+tag@sub.example.com', 'USER@Example.COM'])('accepts %s', (e) => {
    expect(parseEmail(e)).not.toBeNull();
  });
  it.each(['', 'plain', 'a@b', '@x.com', 'a@@x.com', 'a b@x.com', '.a@x.com', 'a..b@x.com', 'a@-x.com', 'a@x.c', `${'a'.repeat(65)}@x.com`, 'a@x.com\r\nBcc: z@z.com'])(
    'rejects %j',
    (e) => expect(parseEmail(e)).toBeNull(),
  );
  it('lowercases', () => expect(parseEmail('USER@Example.COM')?.email).toBe('user@example.com'));
});

describe('helpers', () => {
  it('normalizes domain input', () => {
    expect(normalizeDomainInput('https://www.Acme.com/about?x=1')).toBe('acme.com');
    expect(normalizeDomainInput('hi@acme.io')).toBe('acme.io');
    expect(normalizeDomainInput('not a domain')).toBeNull();
    expect(normalizeDomainInput('localhost')).toBeNull();
  });
  it('flags disposable domains and typos', () => {
    expect(isDisposableDomain('mailinator.com')).toBe(true);
    expect(isDisposableDomain('sub.yopmail.com')).toBe(true);
    expect(isDisposableDomain('acme.com')).toBe(false);
    expect(suggestEmailFix(parseEmail('bob@gmial.com')!)).toBe('bob@gmail.com');
    expect(suggestEmailFix(parseEmail('bob@gmail.com')!)).toBeUndefined();
    expect(suggestEmailFix(parseEmail('bob@acme.com')!)).toBeUndefined();
  });
  it('classifies SMTP replies', () => {
    expect(classifySmtpReply({ code: 250, text: '250 OK' })).toBe('accepted');
    expect(classifySmtpReply({ code: 550, text: '550 5.1.1 user unknown' })).toBe('rejected');
    expect(classifySmtpReply({ code: 550, text: '550 blocked by spamhaus' })).toBe('unknown');
    expect(classifySmtpReply({ code: 450, text: '450 greylisted' })).toBe('unknown');
  });
});

describe('resolveMailHosts', () => {
  beforeEach(() => jest.resetAllMocks());
  it('orders MX by priority', async () => {
    mx.mockResolvedValue([{ exchange: 'b.mail.com', priority: 20 }, { exchange: 'a.mail.com', priority: 10 }]);
    expect(await resolveMailHosts('x.com')).toEqual({ hasMail: true, hosts: ['a.mail.com', 'b.mail.com'] });
  });
  it('treats null MX as no mail', async () => {
    mx.mockResolvedValue([{ exchange: '', priority: 0 }]);
    expect((await resolveMailHosts('x.com')).hasMail).toBe(false);
  });
  it('falls back to A record, else none', async () => {
    mx.mockRejectedValue(Object.assign(new Error('x'), { code: 'ENODATA' }));
    a4.mockResolvedValue(['93.184.216.34']);
    expect(await resolveMailHosts('x.com')).toEqual({ hasMail: true, hosts: ['x.com'] });
    a4.mockResolvedValue([]);
    a6.mockResolvedValue([]);
    expect((await resolveMailHosts('x.com')).hasMail).toBe(false);
  });
  it('rethrows transient DNS errors instead of reporting "no mail"', async () => {
    mx.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }));
    await expect(resolveMailHosts('x.com')).rejects.toThrow();
  });
});

describe('buildVerifyResult', () => {
  const parsed = parseEmail('jane@acme.com')!;
  const mail = { hasMail: true, hosts: ['aspmx.l.google.com'] };
  it('valid when accepted and not catch-all', () => {
    const r = buildVerifyResult({ parsed, mail, smtp: 'accepted', catchAll: false });
    expect(r.status).toBe('valid');
    expect(r.provider).toBe('Google Workspace');
  });
  it('risky when catch-all', () => expect(buildVerifyResult({ parsed, mail, smtp: 'accepted', catchAll: true }).status).toBe('risky'));
  it('invalid when rejected', () => expect(buildVerifyResult({ parsed, mail, smtp: 'rejected', catchAll: false }).status).toBe('invalid'));
  it('invalid when no MX', () =>
    expect(buildVerifyResult({ parsed, mail: { hasMail: false, hosts: [] }, smtp: 'skipped', catchAll: null }).status).toBe('invalid'));
  it('unknown (never valid) when probe inconclusive', () =>
    expect(buildVerifyResult({ parsed, mail, smtp: 'unknown', catchAll: null }).status).toBe('unknown'));
  it('flags role addresses (95% likely real when valid/inconclusive MX) and disposable domains', () => {
    const role = buildVerifyResult({ parsed: parseEmail('info@acme.com')!, mail, smtp: 'accepted', catchAll: false });
    expect(role.checks.roleBased).toBe(true);
    expect(role.confidence).toBe(0.95);
    const roleInconclusive = buildVerifyResult({ parsed: parseEmail('contact@acme.com')!, mail, smtp: 'unknown', catchAll: null });
    expect(roleInconclusive.status).toBe('risky');
    expect(roleInconclusive.confidence).toBe(0.95);
    const disp = buildVerifyResult({ parsed: parseEmail('a@mailinator.com')!, mail, smtp: 'accepted', catchAll: false });
    expect(disp.status).toBe('risky');
  });
  it('gmail without a probe is unknown, with a typo suggestion for gmial', () => {
    const g = buildVerifyResult({ parsed: parseEmail('x@gmail.com')!, mail: { hasMail: true, hosts: ['gmail-smtp-in.l.google.com'] }, smtp: 'skipped', catchAll: null });
    expect(g.status).toBe('unknown');
    expect(g.provider).toBe('Gmail');
    const t = buildVerifyResult({ parsed: parseEmail('x@gmial.com')!, mail: { hasMail: true, hosts: ['mx.gmial.com'] }, smtp: 'accepted', catchAll: false });
    expect(t.suggestion).toBe('x@gmail.com');
    expect(t.status).toBe('risky');
  });
});

describe('smtpProbe against a local fake server', () => {
  let server: Server;
  let port: number;
  const accepts = new Set(['real@acme.com']);

  beforeAll(async () => {
    server = createServer((socket) => {
      socket.write('220 fake ESMTP\r\n');
      socket.on('data', (d) => {
        for (const line of d.toString().split('\r\n').filter(Boolean)) {
          if (/^EHLO/i.test(line)) socket.write('250-fake\r\n250 OK\r\n');
          else if (/^MAIL FROM/i.test(line)) socket.write('250 OK\r\n');
          else if (/^RCPT TO:<(.+)>/i.test(line)) {
            const rcpt = line.match(/<(.+)>/)![1];
            socket.write(accepts.has(rcpt) ? '250 OK\r\n' : '550 5.1.1 User unknown\r\n');
          } else if (/^QUIT/i.test(line)) {
            socket.write('221 bye\r\n');
            socket.end();
          }
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('accepts a real mailbox, rejects a missing one', async () => {
    const out = await smtpProbe({ host: '127.0.0.1', port, helo: 'test.local', from: 'v@test.local', rcpts: ['real@acme.com', 'ghost@acme.com'] });
    expect(out).toEqual(['accepted', 'rejected']);
  });
  it('returns unknown when nothing is listening', async () => {
    const out = await smtpProbe({ host: '127.0.0.1', port: 1, helo: 'x', from: 'v@x.y', rcpts: ['a@b.co'], timeoutMs: 1500 });
    expect(out).toEqual(['unknown']);
  });
});

describe('scraping', () => {
  const html = `
    <a href="mailto:Sales@Acme.com?subject=hi">Email</a>
    <p>Reach jane.doe [at] acme.com or ceo@other.com or logo@2x.png</p>
    <h3>Jane Doe</h3><h3>Our Team</h3><strong>John Smith</strong>
    <script type="application/ld+json">{"@type":"Person","name":"Amy Lee"}</script>`;
  it('extracts only on-domain emails, incl. obfuscated', () => {
    expect(extractEmails(html, 'acme.com').sort()).toEqual(['jane.doe@acme.com', 'sales@acme.com']);
  });
  it('extracts person names and ignores headings', () => {
    const names = extractPeople(html).map((p) => `${p.first} ${p.last}`).sort();
    expect(names).toEqual(['Amy Lee', 'Jane Doe', 'John Smith']);
  });
  it('infers the naming pattern', () => {
    const people = [{ first: 'Jane', last: 'Doe' }];
    expect(inferPattern(['jane.doe', 'sales'], people)).toBe('first.last');
    expect(inferPattern(['sales', 'info'], people)).toBeNull();
    expect(localFor('flast', { first: 'Jane', last: 'Doe' })).toBe('jdoe');
  });
  it('honours robots.txt', () => {
    const robots = 'User-agent: *\nDisallow: /team\nAllow: /contact';
    expect(robotsAllows(robots, '/team')).toBe(false);
    expect(robotsAllows(robots, '/contact')).toBe(true);
    expect(robotsAllows('', '/team')).toBe(true);
  });
});

describe('EmailToolsService quota', () => {
  const make = (used: number, plan?: string) => {
    const prisma = {
      subscription: { findFirst: jest.fn().mockResolvedValue(plan ? { planCode: plan } : null) },
      emailLookup: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { units: used } }),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const cache = { getOrSet: jest.fn(async (_k: string, _t: number, fn: () => Promise<unknown>) => fn()) };
    return { svc: new EmailToolsService(prisma as never, cache as never), prisma };
  };

  it('blocks a free user at the daily limit with a machine-readable code', async () => {
    const { svc } = make(10);
    await expect(svc.verify('u1', 'a@acme.com')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.verify('u1', 'a@acme.com')).rejects.toMatchObject({ response: { code: 'EMAIL_TOOLS_DAILY_LIMIT_REACHED' } });
  });
  it('domain search needs 3 units', async () => {
    const { svc } = make(8);
    await expect(svc.domainSearch('u1', 'acme.com')).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('does not limit Pro users and does not charge for syntax errors', async () => {
    const { svc, prisma } = make(999, 'PRO');
    expect((await svc.getQuota('u1')).isUnlimited).toBe(true);
    const r = await svc.verify('u1', 'not-an-email');
    expect(r.status).toBe('invalid');
    expect(prisma.emailLookup.create).not.toHaveBeenCalled();
  });
  it('rejects free-mail providers for domain search', async () => {
    const { svc } = make(0);
    await expect(svc.searchDomain('gmail.com')).rejects.toThrow(/company domain/);
  });

  it('distinguishes post-lookup policy rejection (valid) from global policy rejection (inconclusive) when random is 5.1.1 rejected', async () => {
    const dnsLookup = dns.lookup as jest.Mock;
    const dnsMx = dns.resolveMx as jest.Mock;
    dnsMx.mockResolvedValue([{ exchange: '127.0.0.1', priority: 10 }]);
    // Pretend MX resolves to a public IP during private-IP check, while we stub smtpProbeDetailed via server test:
    dnsLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

    let mode: 'per_user_check' | 'global_policy' = 'per_user_check';
    const fakeServer = createServer((sock) => {
      sock.write('220 fake.mx ready\r\n');
      sock.on('data', (chunk) => {
        for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
          if (/^EHLO/i.test(line)) sock.write('250 OK\r\n');
          else if (/^MAIL FROM/i.test(line)) sock.write('250 OK\r\n');
          else if (/^RCPT TO:<(.+)>/i.test(line)) {
            const addr = line.match(/<(.+)>/)![1];
            if (mode === 'global_policy') {
              sock.write('550 5.7.1 Mail rejected for dynamic IP policy reasons\r\n');
            } else if (addr.startsWith('contact@')) {
              sock.write('550 5.7.1 Mail rejected for dynamic IP policy reasons\r\n');
            } else {
              sock.write('550 5.1.1 User does not exist\r\n');
            }
          } else if (/^QUIT/i.test(line)) {
            sock.write('221 bye\r\n');
            sock.end();
          }
        }
      });
    });
    await new Promise<void>((r) => fakeServer.listen(0, '127.0.0.1', r));
    const port = (fakeServer.address() as { port: number }).port;
    const realSmtp = await import('../src/email-tools/email-verify');
    const spy = jest.spyOn(realSmtp, 'smtpProbeDetailed').mockImplementation((opts) =>
      Promise.resolve(
        opts.rcpts.map((addr) => {
          const text =
            mode === 'global_policy' || addr.startsWith('contact@')
              ? '550 5.7.1 Mail rejected for dynamic IP policy reasons'
              : '550 5.1.1 User does not exist';
          return {
            outcome: realSmtp.classifySmtpReply({ code: 550, text }),
            policyRejected: realSmtp.isPolicyRejection({ code: 550, text }),
            code: 550,
            text,
          };
        }),
      ),
    );
    expect(port).toBeGreaterThan(0);
    await new Promise<void>((r) => fakeServer.close(() => r()));

    const { svc } = make(0);
    // Fake address gets 5.1.1 rejected -> invalid
    const fakeRes = await svc.verifyEmail('contacts@codespirit.in');
    expect(fakeRes.status).toBe('invalid');

    // Real address passes user lookup (hits 5.7.1 after random gets 5.1.1) -> valid
    const realRes = await svc.verifyEmail('contact@codespirit.in');
    expect(realRes.status).toBe('valid');

    // Global policy block on random too -> inconclusive smtp for non-role (unknown), 95%-likely risky for role inbox
    mode = 'global_policy';
    const globalNonRole = await svc.verifyEmail('alice@codespirit.in');
    expect(globalNonRole.status).toBe('unknown');
    expect(globalNonRole.checks.smtp).toBe('unknown');

    const globalRole = await svc.verifyEmail('contact@codespirit.in');
    expect(globalRole.checks.smtp).toBe('unknown');
    expect(globalRole.status).toBe('risky');
    expect(globalRole.confidence).toBe(0.95);

    spy.mockRestore();
  });
});

describe('deliverable verdict', () => {
  const mail = { hasMail: true, hosts: ['mx.acme.com'] };
  const parsed = parseEmail('jane@acme.com')!;
  it('maps statuses to a simple yes / no / unsure answer', () => {
    expect(buildVerifyResult({ parsed, mail, smtp: 'accepted', catchAll: false }).deliverable).toBe('yes');
    expect(buildVerifyResult({ parsed, mail, smtp: 'rejected', catchAll: false }).deliverable).toBe('no');
    expect(buildVerifyResult({ parsed, mail: { hasMail: false, hosts: [] }, smtp: 'skipped', catchAll: null }).deliverable).toBe('no');
    expect(buildVerifyResult({ parsed, mail, smtp: 'accepted', catchAll: true }).deliverable).toBe('unsure');
    expect(buildVerifyResult({ parsed, mail, smtp: 'unknown', catchAll: null }).deliverable).toBe('unsure');
  });
});

describe('catch-all site evidence', () => {
  const site = {
    emails: ['ask@acme.com', 'hello@acme.com'],
    people: [{ first: 'Aseem', last: 'Gupta' }, { first: 'Jo', last: 'Li' }],
  };
  it('upgrades when the exact address is published', () => {
    expect(matchSiteEvidence('ask@acme.com', site)?.kind).toBe('listed');
  });
  it('matches a listed team member by name pattern', () => {
    expect(matchSiteEvidence('aseem@acme.com', site)?.kind).toBe('person');
    expect(matchSiteEvidence('aseem.gupta@acme.com', site)?.kind).toBe('person');
    expect(matchSiteEvidence('agupta@acme.com', site)?.kind).toBe('person');
  });
  it('gives no evidence for strangers, role inboxes or too-generic names', () => {
    expect(matchSiteEvidence('random@acme.com', site)).toBeNull();
    expect(matchSiteEvidence('support@acme.com', site)).toBeNull();
    expect(matchSiteEvidence('jo@acme.com', site)).toBeNull();
  });
  it('explains catch-all in the verdict (will not bounce, mailbox unconfirmed)', () => {
    const r = buildVerifyResult({ parsed: parseEmail('x@acme.com')!, mail: { hasMail: true, hosts: ['mx.acme.com'] }, smtp: 'accepted', catchAll: true });
    expect(r.deliverable).toBe('unsure');
    expect(r.verdict).toMatch(/will not bounce/);
  });
});
