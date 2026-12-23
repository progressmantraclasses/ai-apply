/**
 * Prepares what an outreach prompt sees: the parts of a job post that matter (instead of the first N characters),
 * the role a recruiter post is about, and a profile + resume merged so the facts can be ranked for this message.
 */
import type { CandidateProfileDto, ParsedResumeData, WritingVoice } from '@applypilot/shared-types';
import { type Fact, type FactBank, buildFactBank, tokenize } from './fact-bank';
import { extractSkills, sameSkill } from './skills';

const WANTED_HEADING =
  /^(?:(?:key|core|your|job|role|main|minimum|basic|preferred)\s+)*(requirements?|qualifications?|responsibilit(?:y|ies)|skills?|must[\s-]have|nice to have|good to have|tech(?:nology)? stack|what you(?:'|’)?ll do|what you will do|what we(?:'|’)?re looking for|what we are looking for|who you are|about the (?:role|job|position)|job description|the role|experience)\b/i;
const UNWANTED_HEADING =
  /^(?:(?:our|the|company|key)\s+)*(benefits?|perks?|what we offer|compensation|salary|pay|equal opportunity|eeo|diversity|about (?:us|the company)|who we are|our (?:values|culture|story|mission)|how to apply|privacy|disclaimer|legal|application process|interview process)\b/i;
const BOILERPLATE =
  /equal opportunit|regardless of (?:race|gender|age)|reasonable accommodation|privacy policy|background check|health insurance|paid time off|parental leave|401\(?k|free (?:lunch|snacks)|great culture|cookies?\b.*\b(?:accept|consent)/i;
const ASK_LINE = /\b(require|must|responsib|experience (?:with|in)|proficien|hands[\s-]on|you will|you'll|looking for|hiring|we need|knowledge of|familiar)/i;

/**
 * Shortens long text by relevance. The first lines (what the post is about) come first, then the lines about the work
 * and its requirements, then the rest while there is room. Whole lines only, so nothing is cut mid-sentence.
 */
export function digestContext(text: string, max = 3400, target = ''): string {
  const src = (text || '').trim();
  if (src.length <= max) return src;
  // Pages often arrive as one long line: fall back to sentences.
  const lines = src
    .split(/\r?\n/)
    .flatMap((l) => (l.length > 400 ? l.split(/(?<=[.!?;])\s+/) : [l]))
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.slice(0, 600));
  const wanted = new Set(tokenize(target));
  let section = 0;
  const seen = new Set<string>();
  const scored = lines.map((line, i) => {
    const key = line.toLowerCase();
    const repeated = seen.has(key);
    seen.add(key);
    const heading = line.length < 60;
    if (heading && UNWANTED_HEADING.test(line)) section = -3;
    else if (heading && WANTED_HEADING.test(line)) section = 3;
    let score = section;
    if (BOILERPLATE.test(line)) score -= 5;
    if (ASK_LINE.test(line)) score += 2;
    score += Math.min(4, extractSkills(line).length * 1.5);
    score += tokenize(line).filter((t) => wanted.has(t)).length * 0.5;
    if (repeated) score -= 20;
    return { line, i, score };
  });
  const lead = scored.slice(0, 2);
  const rest = scored.slice(2);
  const ordered = [...lead, ...rest.filter((x) => x.score >= 2), ...rest.filter((x) => x.score < 2 && x.score > -5)];
  const out: string[] = [];
  let used = 0;
  for (const { line } of ordered) {
    if (used + line.length + 1 > max) continue;
    out.push(line);
    used += line.length + 1;
  }
  return out.join('\n');
}

const ROLE_NOUN =
  'engineer|developer|designer|analyst|scientist|manager|intern|architect|consultant|associate|executive|specialist|lead|administrator|recruiter|writer|marketer|tester|accountant|trainee';
const ROLE_RE = new RegExp(
  String.raw`\b(?:hiring|looking for|opening for|openings for|vacancy for|position of|role of|need|seeking|searching for)\s*:?\s+(?:(?:an?|the|our|for|\d+|multiple|talented|experienced|skilled|passionate)\s+)*((?:[A-Za-z][\w+#./&-]*\s+){0,4}?(?:${ROLE_NOUN})(?:\s+intern)?)s?\b`,
  'i',
);

/** "We are hiring a Senior Backend Engineer in Pune" -> "Senior Backend Engineer". Undefined when unclear. */
export function roleFromText(text?: string): string | undefined {
  const m = (text || '').slice(0, 4000).match(ROLE_RE);
  const role = m?.[1]?.replace(/\s+/g, ' ').trim();
  if (!role || role.length < 6 || role.length > 60 || !/\s/.test(role)) return undefined;
  return role;
}

/** Labelled private lines that sometimes sit in a resume. They never help a recruiter message. */
const PRIVATE_LINE =
  /\b(?:date of birth|d\.?o\.?b\.?|gender|sex|marital status|father'?s name|mother'?s name|religion|caste|nationality|passport(?: no)?|aadhaar|pan(?: no| card)?)\s*[:\-–]|\b(?:current|expected)\s+(?:ctc|salary|compensation)\b|\bnotice period\b/i;

export const isPrivateLine = (line: string): boolean => PRIVATE_LINE.test(line);

export function dropPrivateLines(text: string): string {
  return (text || '')
    .split(/\r?\n/)
    .filter((l) => !isPrivateLine(l))
    .join('\n');
}

/** Fact bank for one message: resume-only certificates and achievements included, skills ordered by relevance. */
export function buildOutreachBank(input: {
  profile: CandidateProfileDto;
  resumeData?: unknown;
  resumeText?: string | null;
  target: string;
}): FactBank {
  const rd = (input.resumeData ?? null) as Partial<ParsedResumeData> | null;
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);
  const profile = {
    ...input.profile,
    certifications: [...(input.profile.certifications ?? []), ...strings(rd?.certifications).map((name) => ({ name, issuer: '' }))],
    achievements: [...(input.profile.achievements ?? []), ...strings(rd?.achievements).map((title) => ({ title }))],
  } as CandidateProfileDto;
  const bank = buildFactBank({ profile, resumeData: rd as never, resumeText: input.resumeText });
  const wanted = extractSkills(input.target);
  const all = [...bank.skills];
  const relevant = all.filter((s) => wanted.some((w) => sameSkill(w, s)));
  return {
    ...bank,
    facts: bank.facts.filter((f: Fact) => !isPrivateLine(f.text)),
    // Prompts list only the first ~30 skills, so the ones this job asks for must come first.
    skills: new Set([...relevant, ...all]),
  };
}

/** The tone picked for this message wins over the saved voice; "professional" is the default and changes nothing. */
export function voiceForTone(saved: WritingVoice | undefined, tone?: string): WritingVoice | undefined {
  if (tone === 'friendly') return 'friendly';
  if (tone === 'concise') return 'direct';
  return saved;
}
