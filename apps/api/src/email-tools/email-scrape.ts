import { isRoleLocal } from './email-verify';

/** Public pages that commonly list contact addresses / team members. */
export const SCAN_PATHS = ['/', '/contact', '/contact-us', '/about', '/about-us', '/team', '/careers'];
export const MAX_PAGES = 6;
export const MAX_PAGE_BYTES = 1_500_000;

const EMAIL_IN_TEXT = /[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi;
const IMAGE_TLDS = /\.(png|jpe?g|gif|svg|webp|avif|ico|css|js)$/i;

/** Turns "name [at] site (dot) com" style obfuscation back into plain text. */
export function deobfuscate(text: string): string {
  return text
    .replace(/&#64;|&commat;|%40/gi, '@')
    .replace(/\s*[[({]\s*at\s*[\])}]\s*/gi, '@')
    .replace(/\s*[[({]\s*dot\s*[\])}]\s*/gi, '.');
}

export function stripTags(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

function belongsToDomain(emailDomain: string, domain: string): boolean {
  return emailDomain === domain || emailDomain.endsWith(`.${domain}`);
}

/** Emails published on one page that belong to `domain` (mailto: links first, then visible text). */
export function extractEmails(html: string, domain: string): string[] {
  const found = new Set<string>();
  const add = (raw: string) => {
    const e = raw.trim().toLowerCase().replace(/^mailto:/, '').split('?')[0].replace(/[.,;:]+$/, '');
    const at = e.lastIndexOf('@');
    if (at < 1 || IMAGE_TLDS.test(e) || /@\d+x\./.test(e)) return;
    if (belongsToDomain(e.slice(at + 1), domain)) found.add(e);
  };
  for (const m of html.matchAll(/href\s*=\s*["']mailto:([^"'>]+)["']/gi)) {
    let decoded = m[1];
    try {
      decoded = decodeURIComponent(m[1]);
    } catch {
      // keep raw value if percent-encoding is malformed
    }
    for (const part of decoded.split(',')) add(part);
  }
  const text = deobfuscate(stripTags(html));
  for (const m of text.matchAll(EMAIL_IN_TEXT)) add(m[0]);
  return [...found];
}

const NAME_STOP = new Set([
  'our', 'team', 'meet', 'the', 'about', 'contact', 'join', 'us', 'read', 'more', 'learn', 'get', 'started', 'home',
  'blog', 'press', 'careers', 'jobs', 'privacy', 'terms', 'policy', 'product', 'products', 'pricing', 'features', 'company',
  'customers', 'solutions', 'resources', 'docs', 'support', 'sales', 'book', 'demo', 'sign', 'log', 'in', 'up', 'free',
  'trial', 'new', 'york', 'san', 'francisco', 'los', 'angeles', 'united', 'states', 'india', 'open', 'roles', 'view',
  'all', 'follow', 'find', 'out', 'what', 'we', 'do', 'how', 'it', 'works', 'case', 'studies', 'success', 'stories',
  'chief', 'officer', 'head', 'senior', 'staff', 'engineer', 'engineering', 'design', 'designer', 'manager', 'director',
  'founder', 'co', 'ceo', 'cto', 'coo', 'cfo', 'vp', 'lead', 'advisor', 'investor', 'board', 'leadership', 'values',
  'app', 'download', 'mobile', 'android', 'ios', 'polity', 'indian', 'objectives', 'resolution', 'targets', 'working',
  'professionals', 'college', 'students', 'your', 'our', 'online', 'courses', 'course', 'classes', 'batch', 'subscribe',
  'newsletter', 'testimonials', 'reviews', 'faq', 'faqs', 'partners', 'partner', 'programs', 'program', 'plans', 'plan',
]);

const NAME_RE = /^[A-Z][a-z]{1,20}(?:[-'][A-Z][a-z]{1,15})?\s+[A-Z][a-z]{1,25}(?:[-'][A-Z][a-z]{1,15})?$/;

export interface PersonName {
  first: string;
  last: string;
}

function toPerson(raw: string): PersonName | null {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!NAME_RE.test(clean)) return null;
  const [first, last] = clean.split(' ');
  if (NAME_STOP.has(first.toLowerCase()) || NAME_STOP.has(last.toLowerCase())) return null;
  return { first, last };
}

/** Person names from JSON-LD `Person` blocks and team-card headings (h2-h5 / strong) on team-like pages. */
export function extractPeople(html: string): PersonName[] {
  const people = new Map<string, PersonName>();
  const push = (raw: string) => {
    const p = toPerson(stripTags(raw));
    if (p) people.set(`${p.first}.${p.last}`.toLowerCase(), p);
  };
  for (const block of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (node && typeof node === 'object') {
          const obj = node as Record<string, unknown>;
          if (obj['@type'] === 'Person' && typeof obj.name === 'string') push(obj.name);
          Object.values(obj).forEach(walk);
        }
      };
      walk(JSON.parse(block[1]));
    } catch {
      /* ignore malformed JSON-LD */
    }
  }
  for (const m of html.matchAll(/<(h[2-5]|strong|b)\b[^>]*>([\s\S]{1,80}?)<\/\1>/gi)) push(m[2]);
  return [...people.values()].slice(0, 15);
}

export type PatternId = 'first.last' | 'first_last' | 'firstlast' | 'flast' | 'first' | 'f.last' | 'firstl';

export const PATTERNS: Record<PatternId, (p: PersonName) => string> = {
  'first.last': (p) => `${p.first}.${p.last}`,
  first_last: (p) => `${p.first}_${p.last}`,
  firstlast: (p) => `${p.first}${p.last}`,
  flast: (p) => `${p.first[0]}${p.last}`,
  first: (p) => p.first,
  'f.last': (p) => `${p.first[0]}.${p.last}`,
  firstl: (p) => `${p.first}${p.last[0]}`,
};

const clean = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
export function localFor(pattern: PatternId, p: PersonName): string {
  return PATTERNS[pattern]({ first: clean(p.first), last: clean(p.last) });
}

/**
 * Infers the company's email naming scheme. Prefers a pattern confirmed by known name + published address pairs;
 * otherwise falls back to the shape of non-role addresses found on the site.
 */
export function inferPattern(foundLocals: string[], people: PersonName[]): PatternId | null {
  const person = foundLocals.filter((l) => !isRoleLocal(l));
  if (!person.length) return null;
  const score = new Map<PatternId, number>();
  for (const pid of Object.keys(PATTERNS) as PatternId[]) {
    const n = people.filter((p) => person.includes(localFor(pid, p))).length;
    if (n) score.set(pid, n);
  }
  if (score.size) return [...score.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const shape = (l: string): PatternId | null =>
    /^[a-z]{2,}\.[a-z]{2,}$/.test(l) ? 'first.last' : /^[a-z]{2,}_[a-z]{2,}$/.test(l) ? 'first_last' : null;
  const shapes = person.map(shape).filter(Boolean) as PatternId[];
  if (!shapes.length || shapes.length < person.length / 2) return null;
  const tally = new Map<PatternId, number>();
  shapes.forEach((s) => tally.set(s, (tally.get(s) ?? 0) + 1));
  return [...tally.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

export interface SiteEvidence {
  kind: 'listed' | 'person';
  detail: string;
}

/**
 * Public-web evidence that a mailbox is real, used when the mail server cannot tell (catch-all domains):
 * the exact address is published on the company site, or its local part matches a person listed on the site.
 */
export function matchSiteEvidence(
  email: string,
  site: { emails: string[]; people: PersonName[]; origin?: string | null },
): SiteEvidence | null {
  const lower = email.toLowerCase();
  const domain = lower.split('@')[1] ?? '';
  if (site.emails.map((e) => e.toLowerCase()).includes(lower)) {
    return { kind: 'listed', detail: `${email} is published on the public company website.` };
  }
  const local = lower.split('@')[0];
  if (isRoleLocal(local)) return null;
  for (const person of site.people) {
    for (const pid of Object.keys(PATTERNS) as PatternId[]) {
      const candidate = localFor(pid, person);
      if (candidate !== local) continue;
      if ((pid === 'first' || pid === 'firstl') && candidate.length < 4) continue; // too generic to mean anything
      return {
        kind: 'person',
        detail: `"${person.first} ${person.last}" is listed on ${domain}, and ${local}@ matches their name (${pid} format).`,
      };
    }
  }
  return null;
}

/** Very small robots.txt reader: is `path` allowed for generic crawlers? */
export function robotsAllows(robotsTxt: string, path: string): boolean {
  let applies = false;
  const disallow: string[] = [];
  const allow: string[] = [];
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    const m = line.match(/^(user-agent|disallow|allow)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') applies = value === '*';
    else if (applies && value) (key === 'disallow' ? disallow : allow).push(value);
  }
  const longest = (rules: string[]) => rules.filter((r) => path.startsWith(r)).sort((a, b) => b.length - a.length)[0]?.length ?? -1;
  return longest(allow) >= longest(disallow);
}
