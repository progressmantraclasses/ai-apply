import type { CandidateProfileDto, ExperienceDto, ParsedResumeData, ProjectDto } from '@applypilot/shared-types';
import type { AIProvider } from '../ai/ai-provider';
import { sanitizeUntrusted, wrapUntrusted } from '../common/ai-guard';
import { type FactBank, buildFactBank, norm as factNorm, numberTokens, rankFacts, renderFacts, tokenize } from '../ai/quality/fact-bank';
import { checkGrounding } from '../ai/quality/grounding';
import { simplifyWords, styleGuide } from '../ai/quality/humanizer';
import { type JobKeywords, compactJd, jdRequirements, jobKeywords } from '../ai/quality/jd-brief';
import { TASK_CONFIG, parseJsonLoose } from '../ai/quality/pipeline';
import { canonicalSkill, extractSkills, sameSkill } from '../ai/quality/skills';
import { type AtsReport, scoreAts } from './ats-score';
import { type EnrichedResume, careerProfile, enrichFromProfile, key, normalizeResumeData, similarity, sourceBullets } from './resume-data';
import { type ResumeTemplate, fitResume } from './resume-render';

export interface TailorJob {
  title: string;
  company: string;
  description: string;
}

export interface TailorChange {
  section: 'summary' | 'skills' | 'experience' | 'project' | 'certifications' | 'achievements' | 'projects-order' | 'length';
  label: string;
  before: string;
  after: string;
  /** Why this change helps, shown next to the diff. */
  reason?: string;
}

export interface TailorResult {
  data: ParsedResumeData;
  changes: TailorChange[];
  /** Rewrites the model produced that were rejected because they added facts not in the original resume. */
  rejected: string[];
  provider: string;
  model: string;
  ats?: { before: AtsReport; after: AtsReport };
  attempts?: number;
  /** Model calls made (a long resume is split into parallel calls; a repair call only carries the failing lines). */
  llmCalls?: number;
}

export const TAILOR_SYSTEM =
  'You tailor an existing resume to a job description. You only rephrase, reorder and emphasise facts that already exist in the resume. You never add employers, titles, dates, degrees, projects, skills, tools, numbers or results that are not in the resume. Return only the requested JSON.';

const text = (v: unknown, max: number): string => (typeof v === 'string' ? sanitizeUntrusted(v, max).text.replace(/\r/g, '').trim() : '');

/** Above this many characters of source bullets the resume is rewritten in parallel parts instead of being shortened. */
const CHUNK_CHARS = 5500;
const MAX_CHUNKS = 3;

// ---------------------------------------------------------------------------------------------------------------
// Prompt

interface Entry {
  id: string;
  kind: 'experience' | 'project';
  index: number;
  label: string;
  head: string;
  /** Resume bullets first, then profile-only facts about the same job / project. `from` indexes into this list. */
  sources: string[];
  /** How many of `sources` are on the resume itself. */
  own: number;
  technologies: string[];
}

const dates = (e: { startDate?: string | null; endDate?: string | null; isCurrent?: boolean }) => [e.startDate, e.isCurrent ? 'Present' : e.endDate].filter(Boolean).join(' - ');

function entriesOf(r: EnrichedResume): Entry[] {
  const exp = r.data.experiences.map((e, i): Entry => {
    const own = sourceBullets(e.description);
    return {
      id: `e${i}`,
      kind: 'experience',
      index: i,
      label: `experience:${e.company}`,
      head: [`${e.designation} at ${e.company}`, e.employmentType, dates(e)].filter(Boolean).join(' | '),
      sources: [...own, ...(r.extraExperience[i] ?? [])],
      own: own.length,
      technologies: [],
    };
  });
  const proj = (r.data.projects ?? []).map((p, i): Entry => {
    const own = sourceBullets(p.description);
    return {
      id: `p${i}`,
      kind: 'project',
      index: i,
      label: `project:${p.title}`,
      head: [p.title, p.technologies?.length ? `Tech: ${p.technologies.join(', ')}` : ''].filter(Boolean).join(' | '),
      sources: [...own, ...(r.extraProject[i] ?? [])],
      own: own.length,
      technologies: p.technologies ?? [],
    };
  });
  return [...exp, ...proj].filter((e) => e.sources.length > 0);
}

const renderEntry = (e: Entry): string =>
  [`${e.id} (${e.kind}) ${e.head}`, ...e.sources.map((s, i) => `  [${i}]${i >= e.own ? ' (from profile)' : ''} ${s}`)].join('\n');

function chunkEntries(entries: Entry[]): Entry[][] {
  const sizes = entries.map((e) => renderEntry(e).length);
  const total = sizes.reduce((a, b) => a + b, 0);
  const parts = Math.min(MAX_CHUNKS, Math.ceil(total / CHUNK_CHARS));
  if (parts <= 1) return [entries];
  const target = total / parts;
  const out: Entry[][] = [[]];
  let used = 0;
  entries.forEach((e, i) => {
    if (used >= target && out.length < parts) {
      out.push([]);
      used = 0;
    }
    out[out.length - 1].push(e);
    used += sizes[i];
  });
  return out;
}

function careerLines(data: ParsedResumeData, profile: Partial<CandidateProfileDto> | null): string {
  const years = data.experienceYears ?? profile?.experienceYears;
  const certs = [...new Set([...(data.certifications ?? []), ...(profile?.certifications ?? []).slice(0, 8).map((c) => [c.name, c.issuer].filter(Boolean).join(' - '))])];
  const wins = [...new Set([...(data.achievements ?? []), ...(profile?.achievements ?? []).slice(0, 8).map((a) => [a.title, a.description].filter(Boolean).join(': '))])];
  return [
    data.currentDesignation || profile?.currentDesignation ? `Current title: ${data.currentDesignation || profile?.currentDesignation}` : '',
    years != null ? `Total experience (years): ${years}` : '',
    data.summary ? `Current summary: ${data.summary}` : '',
    data.skills.length ? `Skills: ${data.skills.join(', ')}` : '',
    data.educations.length
      ? `Education: ${data.educations.map((e) => [e.degree, e.fieldOfStudy, e.institution, dates(e), e.grade].filter(Boolean).join(', ')).join('; ')}`
      : '',
    certs.length ? `Certifications: ${certs.join('; ')}` : '',
    wins.length ? `Achievements: ${wins.join('; ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

interface PromptParts {
  data: ParsedResumeData;
  profile: Partial<CandidateProfileDto> | null;
  bank: FactBank;
  job: TailorJob;
  kw: JobKeywords;
  matched: string[];
  missing: string[];
  entries: Entry[];
  /** Only one of the parallel parts writes the summary. */
  summary: boolean;
  voice?: string;
}

export function buildTailorPrompt(p: PromptParts): string {
  const { kw, job } = p;
  const req = jdRequirements(job.description, 10);
  const mustHave = kw.mustHave.filter((k) => p.matched.includes(k));
  const nice = kw.niceToHave.filter((k) => p.matched.includes(k));
  // The proof that matters most for THIS job, picked across resume and profile (projects, awards, certificates too).
  const facts = p.summary
    ? rankFacts(p.bank, `${job.title}\n${job.title}\n${compactJd(job.description, 4000)}`, { limit: 8, perTypeLimit: { education: 1, summary: 0, certification: 2, achievement: 2 } })
    : [];
  return [
    'Rewrite the resume content for the target job. Output JSON exactly:',
    `{${p.summary ? '"summary": string, ' : ''}"entries": [{"id": string, "bullets": [{"from": number[], "text": string}]}]}`,
    'RULES:',
    '1. Return every entry id listed under ENTRIES once. "from" lists the [n] source lines of that same entry the bullet is built from. Never move a fact, tool or number from one entry to another.',
    '2. Most relevant bullet for this job first. 3-6 bullets for the most recent roles, 2-4 for older roles and projects. You may merge two source lines or leave out a line that does not help for this job, but never leave out a line that has a number.',
    '3. Each bullet is ONE line (12-28 words): strong past-tense action verb + what was done + how / with which tool + the result if the source states one. Do not start two bullets of one entry with the same verb. No full stop at the end.',
    "4. Use the JD's exact keyword wording ONLY where the source line genuinely describes that work.",
    '5. Keep every number exactly as written. NEVER add a number, percentage, team size, user count or outcome ("improving performance", "ensuring reliability") that the source line does not state. With no result in the source, describe scope and tools instead.',
    '6. Do NOT mention tools or skills that are not in that entry, even if the JD asks for them. Do not raise seniority and do not claim leadership, ownership or scale the source does not state.',
    p.summary
      ? '7. summary: 2-3 sentences, 35-65 words, for this role: who the candidate is (title, years only if stated), the 1-2 strongest relevant proofs from MOST RELEVANT FACTS, and the stack or domain. No "I", no adjectives about personality.'
      : '',
    styleGuide(p.voice)
      .split('\n')
      .filter((l) => !/first person|start three sentences/i.test(l))
      .join('\n'),
    `Job: ${JSON.stringify({ title: job.title, company: job.company })}`,
    mustHave.length ? `Required keywords the candidate HAS (use these words where true): ${JSON.stringify(mustHave.slice(0, 18))}` : '',
    nice.length ? `Nice-to-have keywords the candidate HAS: ${JSON.stringify(nice.slice(0, 10))}` : '',
    p.missing.length ? `Keywords the candidate LACKS (never mention or hint at them): ${JSON.stringify(p.missing.slice(0, 18))}` : '',
    req.must.length ? `Top requirements of this job:\n${wrapUntrusted('job_requirements', req.must.map((r) => `- ${r}`).join('\n'), 2500)}` : '',
    `JobDescription: ${wrapUntrusted('job_description', compactJd(job.description, req.must.length ? 3500 : 5000), 5200)}`,
    facts.length ? `MOST RELEVANT FACTS for this job (ranked):\n${wrapUntrusted('facts', renderFacts(facts), 6000)}` : '',
    p.summary ? `CANDIDATE:\n${wrapUntrusted('candidate', careerLines(p.data, p.profile), 6000)}` : '',
    `ENTRIES:\n${wrapUntrusted('resume_entries', p.entries.map(renderEntry).join('\n\n'), 40000)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildRepairPrompt(failed: Array<{ id: string; sources: string[]; draft: string; problem: string }>, job: TailorJob): string {
  return [
    `Some resume lines for "${job.title}" were rejected by a fact check. Fix this: rewrite ONLY the lines below using nothing but their source text.`,
    'Output JSON exactly: {"fixes": [{"id": string, "text": string}]}',
    'Remove the reported problem. Keep every number of the source exactly as written. One line each (max 28 words; "summary" may be 2-3 sentences without "I"), starting with an action verb. Add nothing that the source does not say.',
    wrapUntrusted('lines', failed.map((f) => `id: ${f.id}\nsource: ${f.sources.join(' | ')}\nrejected draft: ${f.draft}\nproblem: ${f.problem}`).join('\n\n'), 16000),
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Checks

const NUMBER_WORDS: Record<string, string> = {
  two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', fifteen: '15', twenty: '20', thirty: '30', fifty: '50', dozen: '12', dozens: '12+',
  hundreds: '100+', thousands: '1000+', millions: '1000000+',
};
const NUMBER_WORD_RE = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi');

/** Numbers in a text, with "eight" read as 8 and tool names such as "S3" or "HTML5" ignored. */
function numbersIn(s: string): string[] {
  return numberTokens(
    s
      .replace(/\bper\s?cent\b|\bpercent\b/gi, '%')
      .replace(NUMBER_WORD_RE, (w) => NUMBER_WORDS[w.toLowerCase()])
      .replace(/\b[A-Za-z]+\d[\w.]*/g, ' '),
  );
}
const bare = (n: string) => n.replace(/\+$/, '');
const isMetric = (n: string) => /[%kmbx+]$/.test(n) || n.replace(/\D/g, '').length >= 2;

const SENIOR = /\b(senior|sr\.?|lead|principal|staff|head|expert|veteran|seasoned|chief)\b/gi;
const OUTCOME = 'improv|reduc|increas|boost|enhanc|accelerat|cut|sav|driv|optimi[sz]|streamlin|ensur|strengthen|maximi[sz]|minimi[sz]|eliminat|lead|result|enabl|support';
const TRAILING_OUTCOME = new RegExp(String.raw`,?\s+(?:thereby\s+|which\s+|and\s+)?(?:(?:${OUTCOME})\w*ing|leading to|resulting in)\b[^,;]*$`, 'i');

/** Removes a trailing ", improving reliability" style result when the source never states one. No model call needed. */
function dropUnsupportedOutcome(draft: string, source: string): string {
  const m = draft.match(TRAILING_OUTCOME);
  if (!m || m.index == null || m.index < 25) return draft;
  const verb = m[0].match(new RegExp(OUTCOME, 'i'))?.[0].toLowerCase().slice(0, 5) ?? '';
  const src = source.toLowerCase();
  if (verb && new RegExp(`\\b${verb}`).test(src)) return draft;
  const clause = tokenize(m[0].replace(new RegExp(`(?:${OUTCOME})\\w*`, 'i'), ''));
  // The model may have used another verb for a stated result ("cut" -> "reducing"): the object words are then in the source.
  if (clause.length && clause.filter((t) => src.includes(t.slice(0, 6))).length / clause.length >= 0.5) return draft;
  if (numbersIn(m[0]).length) return draft;
  return draft.slice(0, m.index).trim();
}

function cleanLine(raw: string, source: string): string {
  const line = simplifyWords(raw)
    .replace(/\s+/g, ' ')
    .replace(/^[-*•·▪]\s*/, '')
    .replace(/\s+—\s+/g, ', ')
    .replace(/^I\s+(?=[a-z])/, '')
    .replace(/[.;,\s]+$/, '')
    .trim();
  const out = dropUnsupportedOutcome(line, source);
  return out ? out[0].toUpperCase() + out.slice(1) : '';
}

/** Problem text, or null when every claim in the line is backed by `scope`. */
function checkLine(draft: string, scope: { text: string; bank: FactBank }, maxWords: number): string | null {
  if (/<[^>]{0,30}>|\[[^\]]{0,40}\]|\{\{/.test(draft)) return 'contains a placeholder';
  const count = draft.split(/\s+/).length;
  if (count > maxWords) return `too long (${count} words)`;
  const known = new Set(numbersIn(scope.text).map(bare));
  for (const n of numbersIn(draft)) if (!known.has(bare(n))) return `number "${n}" is not in the source`;
  const src = scope.text.toLowerCase();
  for (const m of draft.matchAll(SENIOR)) {
    if (!new RegExp(`\\b${m[0].toLowerCase().replace('.', '\\.?').slice(0, 4)}`).test(src)) return `"${m[0]}" raises seniority or leadership the source does not state`;
  }
  const errors = checkGrounding(draft, scope.bank).issues.filter((i) => i.severity === 'error' && i.kind !== 'number');
  return errors.length ? errors.map((e) => e.message).join('; ') : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Draft: what the model wrote, checked line by line

interface DraftBullet {
  id: string;
  from: number[];
  text: string;
  problem: string | null;
}
interface Draft {
  summary: DraftBullet | null;
  entries: Map<string, DraftBullet[]>;
  /** Skill order, when the reply has one. Only names already on the resume are used from it. */
  skills?: string[];
}
interface Prepared {
  original: ParsedResumeData;
  enriched: EnrichedResume;
  data: ParsedResumeData;
  profile: Partial<CandidateProfileDto> | null;
  job?: TailorJob;
  kw: JobKeywords | null;
  bank: FactBank;
  entries: Entry[];
  scope: Map<string, { text: string; bank: FactBank }>;
}

function prepare(original: ParsedResumeData, extra?: { profile?: Partial<CandidateProfileDto> | null; job?: TailorJob }): Prepared {
  const profile = careerProfile(extra?.profile);
  const jobText = extra?.job ? `${extra.job.title}\n${extra.job.description}` : '';
  const enriched = enrichFromProfile(normalizeResumeData(original), extra?.job ? profile : null, jobText);
  const { data } = enriched;
  const entries = entriesOf(enriched);
  // Each entry is checked against its own facts only, so a number or tool from one job cannot appear under another.
  const scope = new Map(
    entries.map((e) => {
      const description = e.sources.join('\n');
      const bank =
        e.kind === 'experience'
          ? buildFactBank({ resumeData: { experiences: [{ ...data.experiences[e.index], description }] } })
          : buildFactBank({ resumeData: { projects: [{ ...(data.projects as ProjectDto[])[e.index], description }] } });
      for (const s of extractSkills(e.head)) bank.skills.add(s);
      for (const t of e.technologies) bank.skills.add(canonicalSkill(t) ?? t);
      return [e.id, { text: `${e.head}\n${description}`, bank }] as const;
    }),
  );
  const years = data.experienceYears ?? profile?.experienceYears;
  const bank = buildFactBank({
    profile: profile ?? undefined,
    resumeData: data,
    resumeText: [years != null ? `${years} years` : '', ...(data.certifications ?? []), ...(data.achievements ?? [])].join('\n'),
  });
  return { original, enriched, data, profile, job: extra?.job, kw: extra?.job ? jobKeywords(extra.job.description) : null, bank, entries, scope };
}

function summaryScope(p: Prepared): { text: string; bank: FactBank } {
  return { text: `${careerLines(p.data, p.profile)}\n${p.bank.facts.map((f) => `${f.title} ${f.text}`).join('\n')}`, bank: p.bank };
}

function checkSummary(p: Prepared, raw: string): DraftBullet {
  const value = simplifyWords(raw)
    .replace(/\s+/g, ' ')
    .replace(/\b(?:highly |very )?(?:results-driven|detail-oriented|passionate|motivated|dynamic|seasoned)\s+/gi, '')
    .trim();
  const line = value ? value[0].toUpperCase() + value.slice(1) : '';
  const problem = /\b(I|my|me)\b/.test(line.replace(/\bI\/O\b/g, '')) ? 'written in first person' : checkLine(line, summaryScope(p), 85);
  return { id: 'summary', from: [], text: line, problem };
}

/** Which source lines a bullet covers when the model did not say. */
function inferFrom(line: string, sources: string[]): number[] {
  const scored = sources.map((s, i) => ({ i, r: similarity(line, s) })).filter((x) => x.r >= 0.45);
  return scored.sort((a, b) => b.r - a.r).slice(0, 2).map((x) => x.i);
}

function checkBullet(p: Prepared, e: Entry, id: string, raw: string, from: number[]): DraftBullet {
  const source = e.sources.join('\n');
  const line = cleanLine(raw, source);
  const cited = from.length ? from : inferFrom(line, e.sources);
  return { id, from: cited, text: line, problem: checkLine(line, p.scope.get(e.id)!, 45) };
}

type Raw = Record<string, unknown>;
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x): x is Raw => Boolean(x) && typeof x === 'object') : []);

/** Reads the reply: the `entries` format above, or the plain {experiences, projects} format with a description each. */
function readDraft(p: Prepared, raw: unknown): Draft {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Raw;
  const newSummary = text(o.summary, 1500);
  const summary = newSummary && newSummary !== (p.data.summary ?? '') ? checkSummary(p, newSummary) : null;
  const entries = new Map<string, DraftBullet[]>();
  for (const e of p.entries) {
    const byId = list(o.entries).find((r) => r.id === e.id);
    let lines: Array<{ text: string; from: number[] }> = [];
    if (byId && Array.isArray(byId.bullets)) {
      lines = byId.bullets.map((b: unknown) => {
        const r = (b && typeof b === 'object' ? b : { text: b }) as Raw;
        const from = (Array.isArray(r.from) ? r.from : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < e.sources.length);
        return { text: text(r.text, 600), from: [...new Set(from)] };
      });
    } else {
      const hit =
        e.kind === 'experience'
          ? list(o.experiences).find((r) => key(String(r.company ?? '')) === key(p.data.experiences[e.index].company) && key(String(r.designation ?? '')) === key(p.data.experiences[e.index].designation))
          : list(o.projects).find((r) => key(String(r.title ?? '')) === key((p.data.projects as ProjectDto[])[e.index].title));
      lines = sourceBullets(text(hit?.description, 4000)).map((t) => ({ text: t, from: [] }));
    }
    const bullets = lines.filter((l) => l.text).map((l, i) => checkBullet(p, e, `${e.id}b${i}`, l.text, l.from));
    if (!bullets.length) continue;
    // A number that was in the source but in none of the new lines has been lost: that line must be fixed too.
    const kept = new Set(bullets.flatMap((b) => numbersIn(b.text)).map(bare));
    for (const b of bullets) {
      if (b.problem) continue;
      const lost = b.from.flatMap((i) => numbersIn(e.sources[i])).filter((n) => isMetric(n) && !kept.has(bare(n)));
      if (lost.length) b.problem = `dropped the number ${[...new Set(lost)].join(', ')}`;
    }
    entries.set(e.id, bullets);
  }
  const skills = (Array.isArray(o.skills) ? o.skills : []).filter((s): s is string => typeof s === 'string');
  return { summary, entries, skills };
}

const failures = (d: Draft): DraftBullet[] => [...(d.summary?.problem ? [d.summary] : []), ...[...d.entries.values()].flat().filter((b) => b.problem)];
const isEmpty = (d: Draft): boolean => !d.summary && d.entries.size === 0;

/** Puts the repair reply in place of the failing lines. Lines that still fail stay marked and fall back to the original. */
function applyRepair(p: Prepared, draft: Draft, raw: unknown): void {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Raw;
  const fixes = new Map(list(o.fixes).map((f) => [String(f.id), text(f.text, 1500)]));
  const again = readDraft(p, o);
  if (draft.summary?.problem) {
    const fix = fixes.get('summary');
    const next = fix ? checkSummary(p, fix) : again.summary;
    if (next && !next.problem) draft.summary = next;
  }
  for (const e of p.entries) {
    const bullets = draft.entries.get(e.id);
    const full = again.entries.get(e.id);
    if (!bullets) {
      if (full) draft.entries.set(e.id, full);
      continue;
    }
    if (full && bullets.some((b) => b.problem) && full.every((b) => !b.problem)) {
      draft.entries.set(e.id, full);
      continue;
    }
    bullets.forEach((b, i) => {
      const fix = b.problem ? fixes.get(b.id) : undefined;
      if (!fix) return;
      const next = checkBullet(p, e, b.id, fix, b.from);
      const nums = new Set(numbersIn(next.text).map(bare));
      const lost = b.from.flatMap((n) => numbersIn(e.sources[n])).some((n) => isMetric(n) && !nums.has(bare(n)));
      if (!next.problem && !lost) bullets[i] = next;
    });
  }
}

const mentions = (line: string, kws: string[]): boolean => {
  const skills = extractSkills(line);
  const low = line.toLowerCase();
  return kws.some((k) => skills.some((s) => sameSkill(s, k)) || low.includes(k.toLowerCase()));
};

/** Final bullets for one entry: accepted lines, then original lines that carry proof the rewrite left out. */
function assembleEntry(e: Entry, bullets: DraftBullet[], kws: string[]): { lines: string[]; accepted: number; rejected: number } {
  const lines: string[] = [];
  const covered = new Set<number>();
  let accepted = 0;
  let rejected = 0;
  const push = (line: string): boolean => {
    if (lines.some((l) => similarity(l, line) >= 0.85 && numbersIn(line).every((n) => numbersIn(l).map(bare).includes(bare(n))))) return false;
    lines.push(line);
    return true;
  };
  for (const b of bullets) {
    if (!b.problem) {
      if (push(b.text)) accepted += 1;
      b.from.forEach((i) => covered.add(i));
      continue;
    }
    rejected += 1;
    for (const i of b.from) {
      if (i < e.own && !covered.has(i)) push(e.sources[i]);
      covered.add(i);
    }
  }
  for (let i = 0; i < e.own; i += 1) {
    if (covered.has(i)) continue;
    const s = e.sources[i];
    if (lines.length < 3 || numbersIn(s).some(isMetric) || mentions(s, kws)) push(s);
  }
  return { lines, accepted, rejected };
}

function relevance(item: ProjectDto, jdTokens: Set<string>, jdSkills: string[]): number {
  let score = 0;
  for (const t of tokenize(`${item.title} ${item.description ?? ''}`)) if (jdTokens.has(t)) score += 1;
  const skills = [...(item.technologies ?? []), ...extractSkills(`${item.title} ${item.description ?? ''}`)];
  for (const k of jdSkills) if (skills.some((s) => sameSkill(s, k))) score += 4;
  return score;
}

/** Builds the tailored resume. Employers, titles, dates, education and contact details are copied, never rewritten. */
function assemble(p: Prepared, draft: Draft): { data: ParsedResumeData; changes: TailorChange[]; rejected: string[] } {
  const { original, data, kw, job, profile } = p;
  const changes: TailorChange[] = [];
  const rejected: string[] = [];
  const jdAll = kw?.all ?? [];

  let summary = data.summary;
  if (draft.summary) {
    if (draft.summary.problem) rejected.push('summary');
    else if (draft.summary.text !== (data.summary ?? '')) {
      summary = draft.summary.text;
      changes.push({ section: 'summary', label: 'Summary', before: data.summary ?? '', after: summary, reason: 'Aimed at this role using only facts from your resume' });
    }
  }

  const wanted = [...new Set((draft.skills ?? []).map(key))];
  const ordered = wanted.map((k) => data.skills.find((s) => key(s) === k)).filter((s): s is string => Boolean(s));
  let skills = [...ordered, ...data.skills.filter((s) => !ordered.includes(s))];
  if (kw) {
    // Same skill, JD's spelling ("Node" -> "Node.js", "postgres" -> "PostgreSQL"): helps exact-match ATS filters.
    skills = skills.map((s) => {
      const canon = canonicalSkill(s);
      return canon && canon !== s && kw.all.includes(canon) ? canon : s;
    });
    skills = skills.filter((s, i) => skills.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i);
    // JD-relevant skills first: deterministic, no model involved.
    const rel = (s: string) => (kw.mustHave.some((k) => sameSkill(k, s)) ? 0 : kw.niceToHave.some((k) => sameSkill(k, s)) ? 1 : 2);
    skills = skills.map((s, i) => ({ s, i })).sort((a, b) => rel(a.s) - rel(b.s) || a.i - b.i).map((x) => x.s);
  }
  if (skills.join('|') !== original.skills.join('|')) {
    const added = p.enriched.addedSkills;
    changes.push({
      section: 'skills',
      label: 'Skills',
      before: original.skills.join(', '),
      after: skills.join(', '),
      reason: `JD-relevant skills first, in the JD's spelling${added.length ? `. Added from your profile: ${added.join(', ')}` : ''}`,
    });
  }

  const rewrite = <T extends ExperienceDto | ProjectDto>(item: T, id: string, section: TailorChange['section'], label: string, reason: string): T => {
    const e = p.entries.find((x) => x.id === id);
    const bullets = draft.entries.get(id);
    if (!e || !bullets) return item;
    const out = assembleEntry(e, bullets, jdAll);
    if (out.rejected) rejected.push(e.label);
    if (!out.accepted) return item;
    const after = out.lines.join('\n');
    if (after === (item.description ?? '').trim()) return item;
    const left = Array.from({ length: e.own }, (_, i) => e.sources[i]).filter((s) => !out.lines.some((l) => similarity(l, s) >= 0.45));
    changes.push({ section, label, before: item.description ?? '', after, reason: `${reason}${left.length ? `. Left out as less relevant here: ${left.map((l) => l.slice(0, 90)).join('; ')}` : ''}` });
    return { ...item, description: after };
  };
  const experiences = data.experiences.map((e, i) =>
    rewrite(e, `e${i}`, 'experience', `${e.designation} at ${e.company}`, "Action-first bullets using the JD's wording where it is true for you"),
  );
  let projects = data.projects?.map((x, i) => rewrite(x, `p${i}`, 'project', x.title, 'Clearer scope and tools, same facts'));
  for (const title of p.enriched.addedProjects) {
    changes.push({ section: 'project', label: title, before: '', after: projects?.find((x) => x.title === title)?.description ?? '', reason: 'Added from your profile because it fits this job' });
  }

  // Most relevant projects first (stable): deterministic, no model involved.
  if (kw && projects && projects.length > 1) {
    const jdTokens = new Set(tokenize(`${job?.title ?? ''} ${job?.description ?? ''}`));
    const sorted = projects
      .map((x, i) => ({ x, i, r: relevance(x, jdTokens, kw.mustHave) }))
      .sort((a, b) => b.r - a.r || a.i - b.i)
      .map((y) => y.x);
    const names = (xs: ProjectDto[]) => xs.map((x) => x.title).join(', ');
    if (names(sorted) !== names(projects)) {
      changes.push({ section: 'projects-order', label: 'Project order', before: names(projects), after: names(sorted), reason: 'Most relevant project first' });
      projects = sorted;
    }
  }

  // Add real certifications / achievements from the profile that the resume does not show yet (selected, never written).
  let certifications = data.certifications;
  let achievements = data.achievements;
  if (profile && kw) {
    const corpus = factNorm(JSON.stringify(original));
    const jdTokens = new Set(tokenize(job?.description ?? ''));
    const pick = <T,>(items: T[], name: (x: T) => string, label: (x: T) => string, shown: string[], max: number) =>
      items
        .filter((x) => name(x) && !corpus.includes(factNorm(name(x))) && !shown.some((s) => similarity(s, label(x)) >= 0.8))
        .map((x) => ({ x, r: tokenize(label(x)).filter((t) => jdTokens.has(t)).length }))
        .sort((a, b) => b.r - a.r)
        .slice(0, max)
        .map((y) => label(y.x));
    const certs = pick(profile.certifications ?? [], (c) => c.name, (c) => [c.name, c.issuer].filter(Boolean).join(' - '), certifications ?? [], 3);
    if (certs.length) {
      const before = (certifications ?? []).join('; ');
      certifications = [...(certifications ?? []), ...certs];
      changes.push({ section: 'certifications', label: 'Certifications', before, after: certifications.join('; '), reason: 'Added from your profile' });
    }
    const wins = pick(profile.achievements ?? [], (a) => a.title, (a) => [a.title, a.description].filter(Boolean).join(': '), achievements ?? [], 3);
    if (wins.length) {
      const before = (achievements ?? []).join('; ');
      achievements = [...(achievements ?? []), ...wins];
      changes.push({ section: 'achievements', label: 'Achievements', before, after: achievements.join('; '), reason: 'Added from your profile' });
    }
  }

  return {
    data: { ...data, summary, skills, experiences, projects, certifications, achievements, parsedBy: original.parsedBy },
    changes,
    rejected: [...new Set(rejected)],
  };
}

/**
 * Merge an LLM rewrite into the original resume under hard rules: identity fields never change, skills are only
 * re-ordered or respelled, and every line that introduces a number, tool, employer or leadership claim its own job or
 * project does not state is replaced by the original line.
 */
export function mergeTailored(
  original: ParsedResumeData,
  raw: unknown,
  extra?: { profile?: Partial<CandidateProfileDto> | null; job?: TailorJob },
): { data: ParsedResumeData; changes: TailorChange[]; rejected: string[] } {
  const p = prepare(original, extra);
  return assemble(p, readDraft(p, raw));
}

export async function tailorResume(
  provider: AIProvider,
  original: ParsedResumeData,
  job: TailorJob,
  opts: { profile?: Partial<CandidateProfileDto> | null; template?: ResumeTemplate; regenerate?: boolean } = {},
): Promise<TailorResult> {
  const p = prepare(original, { profile: opts.profile, job });
  const kw = p.kw as JobKeywords;
  const report = scoreAts(p.data, job.description, job.title);
  // Profile details about a listed job count as "has", even though the resume does not show them yet.
  const shown = new Set([...report.keywords.mustHaveMatched, ...report.keywords.niceMatched]);
  const facts = p.entries.flatMap((e) => e.sources.slice(e.own)).join('\n');
  const extra = extractSkills(facts);
  const matched = kw.all.filter((k) => shown.has(k) || extra.some((s) => sameSkill(s, k)));
  const missing = kw.all.filter((k) => !matched.includes(k));
  const voice = opts.profile?.preferences?.writing?.voice;
  let meta = { provider: provider.providerName, model: provider.modelName };
  let llmCalls = 0;
  const call = async (prompt: string, temperature: number = TASK_CONFIG.resume.temperature) => {
    llmCalls += 1;
    const out = await provider.generateJson({ system: TAILOR_SYSTEM, prompt, ...TASK_CONFIG.resume, temperature });
    meta = { provider: out.provider, model: out.model };
    return parseJsonLoose(out.data);
  };

  // One call for a normal resume. A long one is split so nothing has to be cut, and the parts run at the same time.
  const chunks = chunkEntries(p.entries);
  const replies = await Promise.allSettled(
    chunks.map((entries, i) =>
      call(buildTailorPrompt({ data: p.data, profile: p.profile, bank: p.bank, job, kw, matched, missing, entries, summary: i === 0, voice }), opts.regenerate ? 0.55 : undefined),
    ),
  );
  const draft: Draft = { summary: null, entries: new Map() };
  for (const r of replies) {
    if (r.status !== 'fulfilled') continue;
    const part = readDraft(p, r.value);
    draft.summary ??= part.summary;
    part.entries.forEach((v, k) => draft.entries.set(k, v));
  }
  if (isEmpty(draft)) {
    const failed = replies.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    throw failed?.reason instanceof Error ? failed.reason : new Error('AI returned no usable resume content');
  }

  // Repair only the lines that failed the fact check. When all pass there is no second call and no judge.
  let attempts = 1;
  const failed = failures(draft);
  if (failed.length) {
    attempts = 2;
    const byId = new Map(p.entries.map((e) => [e.id, e]));
    const lines = failed.map((b) => {
      const e = byId.get(b.id.split('b')[0]);
      const sources = b.id === 'summary' ? [careerLines(p.data, p.profile), ...rankFacts(p.bank, `${job.title} ${job.description}`, { limit: 5 }).map((f) => `${f.title}: ${f.text}`)] : (b.from.length ? b.from.map((i) => e?.sources[i] ?? '') : e?.sources ?? []);
      return { id: b.id, sources, draft: b.text, problem: b.problem ?? '' };
    });
    try {
      applyRepair(p, draft, await call(buildRepairPrompt(lines, job), 0.2));
    } catch {
      // The original wording is used for these lines; a failed repair must not lose the good part of the rewrite.
    }
  }

  const merged = assemble(p, draft);
  // What gets printed is what gets scored: fit to pages first, then compare before / after with the same scorer and JD.
  const weights = new Map<string, number>();
  const weight = (line: string) => {
    let w = weights.get(line);
    if (w === undefined) weights.set(line, (w = (numbersIn(line).some(isMetric) ? 2 : 0) + (mentions(line, kw.all) ? 2 : 0)));
    return w;
  };
  const fit = fitResume(merged.data, { template: opts.template, maxPages: 2, preferFewerPages: true, weight });
  if (fit.removed.length) {
    merged.changes.push({ section: 'length', label: `Trimmed to ${fit.pages} pages`, before: fit.removed.join('\n'), after: '', reason: 'Least relevant lines of the longest entries; every job, date and project is still there' });
  }
  return {
    ...merged,
    data: fit.data,
    ...meta,
    ats: { before: scoreAts(normalizeResumeData(original), job.description, job.title), after: scoreAts(fit.data, job.description, job.title) },
    attempts,
    llmCalls,
  };
}
