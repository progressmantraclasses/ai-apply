import { SKILLS, canonicalSkill, extractSkills, skillCategory } from '../ai/quality/skills';

/**
 * Single-pass version of `extractJdKeywords` for ranking hundreds of jobs per request. It uses the same taxonomy
 * (ai/quality/skills.ts) but runs one combined expression over the text instead of ~130 expressions three times.
 */
export interface JdSkills {
  must: string[];
  nice: string[];
}

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

const NAMES = SKILLS.flatMap((e) => (e.strict ? (e.aliases ?? []) : [e.canonical, ...(e.aliases ?? [])]))
  .map((n) => n.toLowerCase())
  .sort((a, b) => b.length - a.length);
const ALL_RE = new RegExp(String.raw`(?<![a-z0-9+#.])(?:${NAMES.map(esc).join('|')})(?![a-z0-9+#]|\.[a-z])`, 'g');

/** Short names ("Go", "C", "R") only count when written like a list item. */
const STRICT = SKILLS.filter((e) => e.strict).map((e) => ({
  canonical: e.canonical,
  re: new RegExp(String.raw`(?:^|[,/|•·;:()\n-]\s*)${esc(e.canonical.toLowerCase())}(?=\s*(?:[,/|•·;:()\n]|$))`, 'g'),
}));

const NICE_LINE = /(nice to have|good to have|preferred|bonus|plus|desirable|optional)/i;
const HEADING = /[:：]$|^[A-Z][A-Za-z /&-]{2,40}$/;

/** Taxonomy words that are also ordinary English; the text right after them tells which one it is. */
const NOT_A_SKILL: Record<string, RegExp> = {
  excel: /^\s+(?:in|at|as|within|on|and grow|under)\b/,
  react: /^\s+(?:to|quickly|calmly|fast|swiftly)\b/,
  express: /^\s+(?:your|their|our|themselves|yourself|interest|written|consent|or implied|ideas|permission)\b/,
  swift: /^\s+(?:response|resolution|action|delivery|and)\b/,
  spark: /^\s+(?:innovation|creativity|curiosity|joy|interest|ideas|your|conversations?)\b/,
  apollo: /^\s+(?:hospitals?|tyres|pharmacy|clinics?|health|global|munich)\b/,
};

/** Company-boilerplate words ("our operations", "recruiting team") that are only a requirement in their own field. */
const FIELD_ONLY: Record<string, string[]> = {
  Operations: ['operations'],
  Recruiting: ['hr'],
  Accounting: ['finance'],
  'Customer Support': ['support', 'sales'],
};
const TECH_FAMILIES = new Set(['software', 'data', 'devops', 'qa', 'security']);

export function extractJdSkills(title: string, description: string, families: string[]): JdSkills {
  const original = `${title}\n${description}`;
  const text = original.toLowerCase();

  // Character ranges that belong to a "nice to have" section or line.
  const nice: Array<[number, number]> = [];
  let at = 0;
  let inNice = false;
  for (const raw of original.split('\n')) {
    const line = raw.trim();
    if (line) {
      if (line.length < 60 && HEADING.test(line)) inNice = NICE_LINE.test(line);
      if (inNice || NICE_LINE.test(line)) nice.push([at, at + raw.length]);
    }
    at += raw.length + 1;
  }

  const seen = new Map<string, { count: number; main: boolean }>();
  const add = (skill: string, index: number) => {
    const isNice = nice.some(([a, b]) => index >= a && index <= b);
    const prev = seen.get(skill);
    if (prev) {
      prev.count += 1;
      prev.main ||= !isNice;
    } else seen.set(skill, { count: 1, main: !isNice });
  };

  for (const m of text.matchAll(ALL_RE)) {
    const i = m.index ?? 0;
    const guard = NOT_A_SKILL[m[0]];
    if (guard && guard.test(text.slice(i + m[0].length, i + m[0].length + 24)) && !(m[0] === 'excel' && original[i] === 'E')) continue;
    if (m[0] === 'excel' && original[i] === 'e' && /\bto\s$/.test(text.slice(Math.max(0, i - 4), i))) continue;
    const skill = canonicalSkill(m[0]);
    if (skill) add(skill, i);
  }
  for (const s of STRICT) for (const m of text.matchAll(s.re)) add(s.canonical, (m.index ?? 0) + m[0].length - 1);

  const must: string[] = [];
  const niceOut: string[] = [];
  const isTech = families.some((f) => TECH_FAMILIES.has(f));
  for (const [skill, info] of seen) {
    const field = FIELD_ONLY[skill];
    if (field && families.length && !field.some((f) => families.includes(f))) continue;
    const category = skillCategory(skill);
    const minor = category === 'soft' || (category === 'business' && isTech && info.count === 1);
    if (!minor && (info.main || info.count >= 2)) must.push(skill);
    else niceOut.push(skill);
  }
  return { must, nice: niceOut };
}

/** Knowing the left side means knowing the right side, so the right side must not be reported as missing. */
const IMPLIES: Record<string, string[]> = {
  PostgreSQL: ['SQL'],
  MySQL: ['SQL'],
  SQLite: ['SQL'],
  BigQuery: ['SQL'],
  Snowflake: ['SQL'],
  TypeScript: ['JavaScript'],
  React: ['JavaScript'],
  'Next.js': ['React', 'JavaScript'],
  'React Native': ['React', 'JavaScript'],
  Vue: ['JavaScript'],
  Angular: ['JavaScript'],
  Svelte: ['JavaScript'],
  'Node.js': ['JavaScript'],
  Express: ['Node.js', 'JavaScript'],
  NestJS: ['Node.js', 'JavaScript'],
  Django: ['Python'],
  Flask: ['Python'],
  FastAPI: ['Python'],
  Pandas: ['Python'],
  NumPy: ['Python'],
  'Spring Boot': ['Java'],
  Laravel: ['PHP'],
  'Ruby on Rails': ['Ruby'],
  Flutter: ['Dart'],
  'Deep Learning': ['Machine Learning'],
  'GitHub Actions': ['CI/CD'],
  Jenkins: ['CI/CD'],
  Salesforce: ['CRM'],
  HubSpot: ['CRM'],
};

export interface CandidateSkillIndex {
  /** Canonical taxonomy skills the candidate has, implied ones included. */
  known: Set<string>;
  /** Skills outside the taxonomy ("Tally", "GST"), looked up literally in the posting. */
  custom: Array<{ name: string; lower: string }>;
  hasAny: boolean;
}

// Too vague to count as evidence of fit when found in a posting.
const VAGUE = new Set(['work', 'team', 'teamwork', 'management', 'design', 'development', 'learning', 'english', 'hindi', 'computer', 'internet', 'research', 'training', 'support', 'business', 'planning', 'analysis', 'hardworking', 'engineering', 'software', 'technology', 'data', 'service', 'services', 'office']);

export function indexCandidateSkills(skills: string[]): CandidateSkillIndex {
  const known = new Set<string>();
  const custom = new Map<string, string>();
  for (const raw of skills) {
    const name = (raw || '').trim();
    if (!name) continue;
    const exact = canonicalSkill(name);
    // "MS Excel", "Java / Spring Boot" and "AWS (EC2, S3)" contain taxonomy skills without being one exactly.
    const found = exact ? [exact] : extractSkills(name);
    for (const s of found) {
      known.add(s);
      for (const i of IMPLIES[s] ?? []) known.add(i);
    }
    const lower = name.toLowerCase();
    if (!found.length && lower.length >= 3 && lower.length <= 40 && !VAGUE.has(lower)) custom.set(lower, name);
  }
  return { known, custom: [...custom].slice(0, 60).map(([lower, name]) => ({ lower, name })), hasAny: skills.some((s) => s?.trim()) };
}

const isWordChar = (c: string | undefined) => c !== undefined && /[a-z0-9]/.test(c);

/** Whole-word, case-insensitive lookup in already lower-cased text. */
export function mentions(lowerText: string, lowerTerm: string): boolean {
  let i = lowerText.indexOf(lowerTerm);
  while (i >= 0) {
    if (!isWordChar(lowerText[i - 1]) && !isWordChar(lowerText[i + lowerTerm.length])) return true;
    i = lowerText.indexOf(lowerTerm, i + 1);
  }
  return false;
}
