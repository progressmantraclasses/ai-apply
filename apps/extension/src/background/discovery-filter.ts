/**
 * Relevance filter for scraped listings. Job boards often ignore the search term (RemoteOK, YC and others return
 * their whole front page), so we never trust the site to filter: every listing must itself match the query.
 */

import { type JobFilter, type JobLevelInfo, classifyJobLevel, matchesJobFilter } from '@applypilot/config';

const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'in', 'at', 'of', 'to', 'job', 'jobs', 'role', 'roles', 'position', 'positions', 'opening', 'openings', 'hiring', 'work', 'remote', 'wfh']);

/** Level words that make a board's URL search return nothing; they are matched on the listing instead. */
const LEVEL_GROUPS: Record<string, string[]> = {
  intern: ['intern', 'interns', 'internship', 'internships', 'trainee', 'apprentice', 'apprenticeship'],
  fresher: ['fresher', 'freshers', 'graduate', 'entry level', 'entry', 'new grad', 'campus'],
  junior: ['junior', 'jr', 'associate', 'entry level', 'entry'],
  senior: ['senior', 'sr', 'lead', 'staff', 'principal'],
  lead: ['lead', 'staff', 'principal', 'head'],
};
const LEVEL_WORDS = new Set([...Object.keys(LEVEL_GROUPS), 'internship', 'internships', 'interns', 'freshers', 'entry', 'jr', 'sr']);

/** Spelling variants of the same thing: a query word matches any of these in a listing. */
const SYNONYMS: Record<string, string[]> = {
  js: ['javascript', 'js'],
  javascript: ['javascript', 'js'],
  ts: ['typescript', 'ts'],
  typescript: ['typescript', 'ts'],
  node: ['node', 'nodejs', 'node js'],
  nodejs: ['node', 'nodejs', 'node js'],
  frontend: ['frontend', 'front end', 'front-end'],
  backend: ['backend', 'back end', 'back-end'],
  fullstack: ['fullstack', 'full stack', 'full-stack'],
  ml: ['ml', 'machine learning'],
  ai: ['ai', 'artificial intelligence', 'machine learning', 'ml', 'llm'],
  dev: ['dev', 'developer', 'development'],
  developer: ['developer', 'dev', 'engineer', 'development'],
  engineer: ['engineer', 'engineering', 'developer', 'dev'],
  qa: ['qa', 'quality assurance', 'tester', 'test'],
  ui: ['ui', 'user interface'],
  ux: ['ux', 'user experience'],
  devops: ['devops', 'dev ops', 'sre', 'site reliability'],
};

export const normalizeText = (s: string): string =>
  (s || '')
    .toLowerCase()
    .replace(/[_/\\.,;:|()[\]{}"'`+#]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface QueryTerm {
  /** The word as the user typed it. */
  word: string;
  isLevel: boolean;
  /** Every spelling that counts as a match. */
  forms: string[];
}

export function parseQuery(query: string): QueryTerm[] {
  const words = normalizeText(query)
    .split(' ')
    .filter((w) => w && !STOP.has(w));
  return words.map((w) => {
    const level = LEVEL_GROUPS[w] ?? (w === 'internship' || w === 'interns' ? LEVEL_GROUPS.intern : undefined);
    const isLevel = LEVEL_WORDS.has(w);
    const forms = level ?? SYNONYMS[w] ?? [w, `${w}s`];
    return { word: w, isLevel, forms: [...new Set(forms.map(normalizeText))] };
  });
}

/** Query words that belong in a board's search URL (level words are dropped; they are checked on the listing). */
export function searchWords(query: string): string[] {
  return parseQuery(query)
    .filter((t) => !t.isLevel)
    .map((t) => t.word);
}

const hasForm = (hay: string, forms: string[]): boolean => forms.some((f) => new RegExp(`(^| )${esc(f)}( |$)`).test(hay));

export interface ScrapedListing {
  title: string;
  company: string;
  location: string;
  url: string;
  /** Short text of the listing card (tags, blurb). */
  snippet?: string;
}

/**
 * A listing is relevant when every meaningful query word appears in its title or card text. With 4+ words one
 * miss is tolerated. The title must contain at least one non-level word, so "intern" alone never pulls in
 * unrelated "Sales Intern" cards for a "react native intern" search.
 */
export function isRelevant(listing: ScrapedListing, query: string): boolean {
  const terms = parseQuery(query);
  if (terms.length === 0) return true;
  const title = normalizeText(listing.title);
  const text = normalizeText(`${listing.title} ${listing.company} ${listing.snippet ?? ''}`);
  const core = terms.filter((t) => !t.isLevel);
  const levels = terms.filter((t) => t.isLevel);

  const coreHits = core.filter((t) => hasForm(text, t.forms));
  const allowMiss = core.length >= 4 ? 1 : 0;
  if (core.length && coreHits.length < core.length - allowMiss) return false;
  // At least one role word must be in the title itself, or the whole phrase ("react native") must appear together in
  // the card text (a "Mobile Developer Internship" whose stack tag says React-Native). Scattered words in a long
  // blurb do not count.
  if (core.length && !core.some((t) => hasForm(title, t.forms))) {
    const phrase = core.map((t) => t.word).join(' ');
    if (core.length < 2 || !hasForm(text, [phrase])) return false;
  }
  // Level words (intern / junior / senior) may be in the title or card text, but must be present.
  for (const l of levels) if (!hasForm(text, l.forms)) return false;
  return true;
}

const LOCATION_ANY = /\b(remote|anywhere|worldwide|global|work from home)\b/i;

export function matchesLocation(listing: ScrapedListing, location: string): boolean {
  const want = normalizeText(location)
    .split(' ')
    .filter((w) => w && !STOP.has(w));
  if (want.length === 0) return true;
  const where = normalizeText(`${listing.location} ${listing.snippet ?? ''}`);
  if (!listing.location.trim()) return true; // unknown location: do not drop on a guess
  if (LOCATION_ANY.test(listing.location)) return true;
  return want.some((w) => where.includes(w));
}

/** Removes emoji, salary strings and a repeated title from a scraped company/location field. */
export function cleanField(value: string, title = ''): string {
  let v = (value || '').replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ');
  if (title) v = v.split(title).join(' ');
  v = v
    .replace(/[$€£₹]\s?\d[\d,.]*\s?[kKmM]?(\s?[-–]\s?[$€£₹]?\s?\d[\d,.]*\s?[kKmM]?)?/g, ' ')
    .replace(/\b(verified|new|featured|hot|urgent)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return v.length > 70 ? '' : v;
}

export interface FilterResult<T> {
  kept: T[];
  /** How many scraped listings were dropped for not matching the search. */
  dropped: number;
}

export function filterListings<T extends ScrapedListing>(listings: T[], query: string, location: string): FilterResult<T> {
  const seen = new Set<string>();
  const kept: T[] = [];
  let dropped = 0;
  for (const l of listings) {
    const key = `${normalizeText(l.title)}|${normalizeText(l.company)}`;
    if (seen.has(key)) continue; // same job listed twice
    if (!isRelevant(l, query) || !matchesLocation(l, location)) {
      dropped++;
      continue;
    }
    seen.add(key);
    kept.push(l);
  }
  return { kept, dropped };
}


/** Classifies each listing from its title and card text ("Full-time · Bengaluru · 0-1 years"). */
export function levelOf(l: ScrapedListing): JobLevelInfo {
  return classifyJobLevel({ title: l.title, description: `${l.company}
${l.snippet ?? ''}` });
}

export function filterByJobType<T extends ScrapedListing>(listings: T[], filter: JobFilter | undefined): { kept: T[]; hidden: number } {
  if (!filter || (!filter.types.length && filter.experience == null)) return { kept: listings, hidden: 0 };
  const kept = listings.filter((l) => matchesJobFilter(levelOf(l), filter));
  return { kept, hidden: listings.length - kept.length };
}
