/**
 * Job description helpers for the writing engines: keep what the job asks for, drop boilerplate, and never cut a
 * sentence in half. Real postings put the requirements after a long "about us", so a plain `.slice` loses them.
 */
import { type JdKeywords, extractJdKeywords } from './skills';

const REQ_HEADER =
  /\b(requirements?|qualifications?|must[- ]haves?|what (?:you(?:'|’)?ll|you will|we(?:'|’)?re looking for|you(?:'|’)?ll need|you need|you bring)|who you are|responsibilit\w+|the role|role overview|key skills|skills(?: required)?|your (?:role|profile|experience)|duties|day[- ]to[- ]day|nice to have|good to have|preferred|bonus|about the (?:job|role|position)|job description|job summary)\b/i;
const NOISE_HEADER =
  /\b(benefits?|perks|what we offer|compensation|salary|equal opportunity|eeo|diversity|privacy|how to apply|application process|disclaimer)\b/i;
const NOISE_LINE =
  /\b(equal[- ]opportunity|without regard to|race, colou?r|sexual orientation|gender identity|protected veteran|reasonable accommodation|background check|e-verify|401\(?k\)?|health insurance|dental|parental leave|paid time off|unlimited pto|gym|snacks|privacy policy|cookies?|recruitment fraud|unsolicited resumes)\b/i;
const NICE = /(nice to have|good to have|preferred|bonus|desirable|optional)/i;

interface JdLine {
  text: string;
  section: 'intro' | 'need' | 'noise';
  heading: boolean;
}

const isHeading = (l: string): boolean => l.length < 60 && !/^[-*•·▪●]/.test(l) && (/[:：]$/.test(l) || (/^[A-Z][A-Za-z'’ /&-]{2,45}\??$/.test(l) && l.split(' ').length <= 6));

function readLines(jd: string): JdLine[] {
  let section: JdLine['section'] = 'intro';
  const out: JdLine[] = [];
  const raw = (jd || '')
    .replace(/<br\s*\/?>|<\/(?:p|li|div|h\d)>/gi, '\n')
    .replace(/<[^>]{1,200}>/g, ' ')
    .split(/\r?\n/);
  const seen = new Set<string>();
  for (const piece of raw) {
    // A posting pasted as one block still has to be cut at sentence ends, not at a character count.
    const parts = piece.length > 400 ? piece.split(/(?<=[.!?;])\s+/) : [piece];
    for (const p of parts) {
      const text = p.replace(/\s+/g, ' ').trim();
      // Postings often repeat the same marketing line; one copy is enough.
      if (!text || (text.length > 20 && seen.has(text))) continue;
      seen.add(text);
      const heading = isHeading(text);
      if (heading) section = NOISE_HEADER.test(text) ? 'noise' : REQ_HEADER.test(text) ? 'need' : 'intro';
      out.push({ text, section: !heading && NOISE_LINE.test(text) ? 'noise' : section, heading });
    }
  }
  return out;
}

/** The JD within a budget: whole lines only, requirements and responsibilities first in line for space, original order kept. */
export function compactJd(jd: string | null | undefined, maxChars: number): string {
  const all = readLines(jd ?? '');
  const useful = all.filter((l) => l.section !== 'noise');
  const lines = useful.length ? useful : all;
  const total = lines.reduce((n, l) => n + l.text.length + 1, 0);
  if (total <= maxChars) return lines.map((l) => l.text).join('\n');
  const keep = new Set<number>();
  let used = 0;
  const take = (i: number, cap = maxChars) => {
    if (keep.has(i) || used + lines[i].text.length + 1 > cap) return;
    keep.add(i);
    used += lines[i].text.length + 1;
  };
  const idx = (s: JdLine['section']) => lines.map((_, i) => i).filter((i) => lines[i].section === s);
  // A little of the intro first: it says what the company and product are, which a letter needs.
  for (const i of idx('intro')) take(i, Math.floor(maxChars * 0.3));
  for (const i of idx('need')) take(i);
  for (const i of idx('intro')) take(i);
  const kept = [...keep].sort((a, b) => a - b);
  // Only one oversized sentence in the whole text: cut it at a word.
  if (!kept.length && lines.length) return lines[0].text.slice(0, maxChars).replace(/\s+\S*$/, '');
  return kept.map((i) => lines[i].text).join('\n');
}

/** The requirement / responsibility lines themselves, in order, split into needed and nice to have. */
export function jdRequirements(jd: string | null | undefined, max = 10): { must: string[]; nice: string[] } {
  const lines = readLines(jd ?? '');
  const must: string[] = [];
  const nice: string[] = [];
  let inNice = false;
  for (const l of lines) {
    if (l.heading) {
      inNice = NICE.test(l.text);
      continue;
    }
    if (l.section !== 'need' || l.text.length < 4) continue;
    const text = l.text.replace(/^(?:[-*•·▪●\s]+|\d{1,2}[.)]\s+)+/, '').trim();
    const line = text.length > 200 ? `${text.slice(0, 200).replace(/\s+\S*$/, '')}` : text;
    if (line) (inNice || NICE.test(l.text) ? nice : must).push(line);
  }
  return { must: must.slice(0, max), nice: nice.slice(0, Math.ceil(max / 2)) };
}

const GENERIC = new Set(
  `ability able about across activities additional against also and any applicant apply appropriate area areas around assist
  background bachelor bachelors based basic basis be been best both business candidate candidates capable clear closely come
  communication company complete comfortable confident contribute could daily day deep degree deliver demonstrated department
  desire detail develop developing different direct drive duties each effective effectively ensure ensuring environment equivalent
  etc every excellent exceptional experience experienced expertise familiar familiarity fast field first focus following for from
  full good great graduate growing hands have help high highly hiring ideal ideally identify implement improve include including
  individual industry initiative interest internal into issues job join key knowledge large lead learn level looking maintain
  make manage managing master mindset minimum more most motivated multiple must need needed new nice office opportunity organization
  organizational other others own part people perform plus position possess preferred prepare previous prior proactive problem
  process processes professional proficiency proficient proven provide qualifications quality quickly range relevant report
  required requirement requirements responsibilities responsibility responsible role self senior similar skill skills solid
  solutions some someone standard standards strong such support supporting take tasks team teams that their them they things
  this those through time timely together tools track understand understanding university upon using various verbal well what
  when where which while who will with within work working would write written year years you your`.split(/\s+/),
);

/** Loose stem so "payroll processing" matches "processed payroll". */
export const stem = (w: string): string => w.toLowerCase().replace(/(?:ations?|ings?|ments?|ed|es|s)$/, '').slice(0, 9);

export interface JobKeywords extends JdKeywords {
  /** True when the terms come from the JD's own wording because the skill list does not know this field of work. */
  approximate: boolean;
}

/**
 * JD keywords for any field. The skill taxonomy is strong on tech; for a nurse, HR or store-manager posting it finds
 * little, so the JD's own repeated requirement words are used instead of reporting a full match on nothing.
 */
export function jobKeywords(jd: string | null | undefined): JobKeywords {
  const text = jd ?? '';
  const kw = extractJdKeywords(text);
  if (kw.all.length >= 4 || text.trim().length < 80) return { ...kw, approximate: false };
  const req = jdRequirements(text, 30);
  const source = req.must.length >= 2 ? req.must : readLines(text).filter((l) => !l.heading && l.section !== 'noise').map((l) => l.text);
  const seen = new Map<string, { word: string; n: number; at: number }>();
  const known = new Set(kw.all.flatMap((k) => k.toLowerCase().split(/\s+/)).map(stem));
  let at = 0;
  for (const line of source) {
    for (const m of line.matchAll(/[A-Za-z][A-Za-z&/-]{3,}/g)) {
      const word = m[0].replace(/[-/&]+$/, '');
      const low = word.toLowerCase();
      const st = stem(low);
      if (GENERIC.has(low) || st.length < 3 || known.has(st)) continue;
      const cur = seen.get(st);
      if (cur) cur.n += 1;
      else seen.set(st, { word: /^[A-Z]{2,}$/.test(word) ? word : low, n: 1, at: at++ });
    }
  }
  const extra = [...seen.values()].sort((a, b) => b.n - a.n || a.at - b.at).slice(0, 10).map((x) => x.word);
  if (!extra.length) return { ...kw, approximate: false };
  return {
    mustHave: [...kw.mustHave, ...extra],
    niceToHave: kw.niceToHave,
    all: [...kw.all, ...extra],
    counts: { ...kw.counts, ...Object.fromEntries(extra.map((e) => [e, seen.get(stem(e))?.n ?? 1])) },
    approximate: true,
  };
}
