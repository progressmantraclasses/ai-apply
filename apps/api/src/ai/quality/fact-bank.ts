/**
 * Fact Bank: turns profile + resume into small, citable facts and ranks them for a job.
 * Prompts get the top facts (not a raw JSON dump cut by `.slice`), and the grounding checker verifies
 * generated text against the same bank.
 */
import type { CandidateProfileDto, ParsedResumeData } from '@applypilot/shared-types';
import { extractSkills, sameSkill } from './skills';

export type FactType = 'experience' | 'project' | 'achievement' | 'certification' | 'education' | 'summary';

export interface Fact {
  id: string;
  type: FactType;
  /** Company + title, project name, certificate name, institution... */
  title: string;
  /** One bullet / sentence of evidence. */
  text: string;
  skills: string[];
  /** Numeric tokens exactly as written ("40%", "1.2M", "300"). */
  numbers: string[];
  /** 0..1, higher = more recent / current. */
  recency: number;
  source: 'profile' | 'resume';
}

export interface FactBank {
  facts: Fact[];
  /** Lower-cased corpus of everything the candidate told us, for substring/entity checks. */
  corpus: string;
  /** Normalised names: companies, titles, institutions, projects, certs. */
  entities: Set<string>;
  /** Number tokens present anywhere in the data (normalised, e.g. "40", "1.2m"). */
  numbers: Set<string>;
  /** Canonical skills the candidate has. */
  skills: Set<string>;
  identity: { name: string; location?: string; headline?: string };
}

const STOP = new Set(
  'the a an and or of to in for with on at by from as is are was were be been this that these those it its you your our we they their will can using use used build built work worked working team teams role roles job company experience years year plus strong ability skills skill etc'.split(
    ' ',
  ),
);

export const norm = (s: string): string => (s || '').toLowerCase().replace(/[^a-z0-9+#./% -]+/g, ' ').replace(/\s+/g, ' ').trim();

export function tokenize(text: string): string[] {
  return norm(text)
    .split(/[\s/]+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((t) => t.length > 2 && !STOP.has(t) && !/^\d+$/.test(t));
}

/** Number tokens as written: 40%, 1.2M, 3x, 12,000, 99.9. */
export function numberTokens(text: string): string[] {
  const out: string[] = [];
  for (const m of (text || '').matchAll(/\d[\d,]*(?:\.\d+)?\s?(?:%|[kKmMbB]\b|x\b|\+)?/g)) {
    const t = m[0].replace(/[, ]/g, '').toLowerCase();
    if (t) out.push(t);
  }
  return out;
}

const bulletsOf = (desc?: string | null): string[] =>
  (desc || '')
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/)
    .map((l) => l.replace(/^[\s\-•*–·▪●]+/, '').trim())
    .filter((l) => l.length >= 12);

/** Contact lines and personal details are never evidence for anything we write. */
const PRIVATE_LINE =
  /@|https?:|www\.|\+?\d[\d\s()-]{8,}|\b(date of birth|dob|father|mother|gender|marital|nationality|religion|passport|aadhaa?r|pan (?:no|card)|address|ctc|salary|notice period|declare|declaration)\b/i;

/** Evidence lines from resume text that was never parsed into sections. Wrapped lines are joined to their bullet. */
export function looseResumeLines(text?: string | null): string[] {
  const out: string[] = [];
  for (const raw of (text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const isBullet = /^[-•*–·▪●]/.test(line);
    const prev = out[out.length - 1];
    if (!isBullet && prev && /^[a-z(]/.test(line) && !/[.!?]$/.test(prev)) out[out.length - 1] = `${prev} ${line}`;
    else out.push(line.replace(/^[-•*–·▪●\s]+/, ''));
  }
  return out.filter((l) => l.length >= 25 && l.split(/\s+/).length >= 4 && !PRIVATE_LINE.test(l)).slice(0, 60);
}

function mk(
  idx: { n: number },
  type: FactType,
  title: string,
  text: string,
  recency: number,
  source: Fact['source'],
  extraSkills: string[] = [],
): Fact {
  const skills = [...new Set([...extractSkills(`${title} ${text}`), ...extraSkills])];
  return { id: `f${++idx.n}`, type, title, text: text.trim(), skills, numbers: numberTokens(text), recency, source };
}

export function buildFactBank(input: {
  profile?: Partial<CandidateProfileDto> | null;
  resumeData?: Partial<ParsedResumeData> | null;
  resumeText?: string | null;
}): FactBank {
  const { profile, resumeData } = input;
  const idx = { n: 0 };
  const facts: Fact[] = [];
  const seen = new Set<string>();
  const add = (f: Fact) => {
    const key = `${f.type}|${norm(f.title)}|${norm(f.text).slice(0, 80)}`;
    if (seen.has(key) || !f.text) return;
    seen.add(key);
    facts.push(f);
  };

  const entities = new Set<string>();
  const addEntity = (v?: string | null) => {
    const n = norm(v || '');
    if (n.length > 1) entities.add(n);
  };

  const experiences = [
    ...(profile?.experiences ?? []).map((e) => ({ ...e, _src: 'profile' as const })),
    ...(resumeData?.experiences ?? []).map((e) => ({ ...e, _src: 'resume' as const })),
  ];
  experiences.forEach((e, i) => {
    addEntity(e.company);
    addEntity(e.designation);
    const title = [e.designation, e.company].filter(Boolean).join(' at ');
    const recency = e.isCurrent || /present|current/i.test(e.endDate || '') ? 1 : 1 / (1 + (i % 10) * 0.35);
    const bullets = bulletsOf(e.description);
    if (bullets.length === 0 && title) add(mk(idx, 'experience', title, title, recency, e._src));
    for (const b of bullets) add(mk(idx, 'experience', title, b, recency, e._src));
  });

  const projects = [
    ...(profile?.projects ?? []).map((p) => ({ ...p, _src: 'profile' as const })),
    ...(resumeData?.projects ?? []).map((p) => ({ ...p, _src: 'resume' as const })),
  ];
  projects.forEach((p, i) => {
    addEntity(p.title);
    const recency = 0.9 / (1 + i * 0.25);
    const tech = (p.technologies ?? []).filter(Boolean);
    const bullets = bulletsOf(p.description);
    const lead = bullets.length ? bullets : p.description ? [p.description] : [p.title];
    for (const b of lead) add(mk(idx, 'project', p.title, b, recency, p._src, extractSkills(tech.join(' '))));
    tech.forEach((t) => addEntity(t));
  });

  for (const a of profile?.achievements ?? []) {
    addEntity(a.title);
    add(mk(idx, 'achievement', a.title, [a.title, a.description].filter(Boolean).join(': '), 0.8, 'profile'));
  }
  for (const c of profile?.certifications ?? []) {
    addEntity(c.name);
    addEntity(c.issuer);
    add(mk(idx, 'certification', c.name, [c.name, c.issuer].filter(Boolean).join(' - '), 0.5, 'profile'));
  }
  const educations = [...(profile?.educations ?? []), ...(resumeData?.educations ?? [])];
  for (const ed of educations) {
    addEntity(ed.institution);
    addEntity(ed.degree);
    add(
      mk(
        idx,
        'education',
        ed.institution,
        [ed.degree, ed.fieldOfStudy, ed.institution, ed.grade].filter(Boolean).join(', '),
        0.4,
        'profile',
      ),
    );
  }

  // An upload that was never parsed still counts: use its own sentences instead of sending nothing.
  if (!resumeData?.experiences?.length && !resumeData?.projects?.length && input.resumeText) {
    const known = facts.map((f) => norm(f.text));
    for (const line of looseResumeLines(input.resumeText)) {
      const key = norm(line).slice(0, 60);
      if (!known.some((k) => k.includes(key))) add(mk(idx, 'experience', 'Resume', line, 0.5, 'resume'));
    }
  }

  const skillSet = new Set<string>();
  const addSkill = (name?: string | null) => {
    if (!name) return;
    skillSet.add(extractSkills(name)[0] ?? name.trim());
  };
  (profile?.skills ?? []).forEach((sk) => addSkill(sk.name));
  (resumeData?.skills ?? []).forEach((sk) => addSkill(typeof sk === 'string' ? sk : undefined));
  for (const f of facts) f.skills.forEach((k) => skillSet.add(k));

  const summary = resumeData?.summary;
  if (summary) add(mk(idx, 'summary', 'Summary', summary, 0.3, 'resume'));

  const numbers = new Set<string>();
  for (const f of facts) f.numbers.forEach((n) => numbers.add(n));
  // Also numbers that appear only in raw resume text or profile fields (dates, grades, years of experience).
  const rawPieces = [
    input.resumeText || '',
    profile?.experienceYears != null ? String(profile.experienceYears) : '',
    JSON.stringify(profile?.educations ?? []),
    JSON.stringify(profile?.experiences ?? []),
    JSON.stringify(resumeData?.educations ?? []),
    JSON.stringify(resumeData?.experiences ?? []),
  ].join('\n');
  numberTokens(rawPieces).forEach((n) => numbers.add(n));

  const corpus = norm(
    [
      input.resumeText || '',
      JSON.stringify(profile ?? {}),
      JSON.stringify(resumeData ?? {}),
      facts.map((f) => `${f.title} ${f.text}`).join(' '),
    ].join(' '),
  );

  return {
    facts,
    corpus,
    entities,
    numbers,
    skills: skillSet,
    identity: {
      name: profile?.fullName || resumeData?.fullName || '',
      location: profile?.location || resumeData?.location || undefined,
      headline: profile?.currentDesignation || resumeData?.currentDesignation || undefined,
    },
  };
}

export function bankHasSkill(bank: FactBank, skill: string): boolean {
  for (const k of bank.skills) if (sameSkill(k, skill)) return true;
  return false;
}

export interface RankOptions {
  limit?: number;
  types?: FactType[];
  /** Cap per type so one long job does not crowd out projects. */
  perTypeLimit?: Partial<Record<FactType, number>>;
}

/**
 * Ranks facts for a target (job title + description, recruiter post...).
 * Score = IDF-weighted word overlap + big bonus for shared skills + recency + a small metric bonus.
 */
export function rankFacts(bank: FactBank, target: string, opts: RankOptions = {}): Fact[] {
  const pool = bank.facts.filter((f) => !opts.types || opts.types.includes(f.type));
  if (pool.length === 0) return [];
  const targetTokens = new Set(tokenize(target));
  const targetSkills = extractSkills(target);

  const df = new Map<string, number>();
  const docs = pool.map((f) => new Set(tokenize(`${f.title} ${f.text}`)));
  for (const d of docs) for (const t of d) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = (t: string) => Math.log(1 + pool.length / (1 + (df.get(t) ?? 0)));

  const scored = pool.map((f, i) => {
    let overlap = 0;
    for (const t of docs[i]) if (targetTokens.has(t)) overlap += idf(t);
    overlap /= Math.sqrt(docs[i].size || 1);
    const skillHits = f.skills.filter((sk) => targetSkills.some((ts) => sameSkill(ts, sk))).length;
    const metric = f.numbers.length ? 0.4 : 0;
    const score = overlap * 2 + skillHits * 1.5 + f.recency * 0.8 + metric;
    return { f, score };
  });
  scored.sort((a, b) => b.score - a.score);

  const limit = opts.limit ?? 12;
  const perType: Record<string, number> = {};
  const out: Fact[] = [];
  for (const { f } of scored) {
    const cap = opts.perTypeLimit?.[f.type];
    if (cap != null && (perType[f.type] ?? 0) >= cap) continue;
    out.push(f);
    perType[f.type] = (perType[f.type] ?? 0) + 1;
    if (out.length >= limit) break;
  }
  return out;
}

/** Compact prompt text; each line carries its id so a model can cite facts and a checker can verify. */
export function renderFacts(facts: Fact[]): string {
  return facts.map((f) => `[${f.id}] (${f.type}) ${f.title}: ${f.text}`).join('\n');
}

/** Identity block that is safe to send for any task (no salary / notice / ids). */
export function renderIdentity(bank: FactBank, profile?: Partial<CandidateProfileDto> | null): string {
  const parts = [
    bank.identity.name && `Name: ${bank.identity.name}`,
    bank.identity.headline && `Current/target title: ${bank.identity.headline}`,
    bank.identity.location && `Location: ${bank.identity.location}`,
    profile?.experienceYears != null && `Total experience (years): ${profile.experienceYears}`,
    bank.skills.size ? `Skills: ${[...bank.skills].slice(0, 30).join(', ')}` : '',
  ].filter(Boolean);
  return parts.join('\n');
}
