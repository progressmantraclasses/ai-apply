/**
 * Cover letter engine: a letter written for THIS job at THIS company from the candidate's real facts, in their voice.
 * The model writes only the body paragraphs; salutation, closing and signature are added here so they are always right.
 */
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { sanitizeUntrusted, wrapUntrusted } from '../../common/ai-guard';
import type { AIProvider } from '../ai-provider';
import { type FactBank, rankFacts, renderFacts, renderIdentity, tokenize } from './fact-bank';
import { checkGrounding } from './grounding';
import { autoClean, checkStyle, styleCritique, styleGuide } from './humanizer';
import { judgeText } from './judge';
import { TASK_CONFIG, parseJsonLoose, runQualityLoop, words } from './pipeline';
import { extractJdKeywords, sameSkill } from './skills';

export type LetterVariant = 'FULL' | 'SHORT';
export type LetterAngle = 'balanced' | 'impact' | 'story' | 'concise';

export interface CoverLetterInput {
  company: string;
  jobTitle: string;
  jobDescription?: string;
  recruiterName?: string;
  variant?: LetterVariant;
  angle?: LetterAngle;
  /** "Mention my move from X to Y", etc. Untrusted. */
  note?: string;
  /** Hard character limit of a form field, if any. */
  maxChars?: number;
  /** Recent letters (bodies) so a new one never reuses their sentences. */
  recentLetters?: string[];
}

export interface CoverLetterOutput {
  /** Salutation + paragraphs + closing + signature, ready to paste. */
  text: string;
  paragraphs: string[];
  variant: LetterVariant;
  quality: { attempts: number; passed: boolean; issues: string[]; score?: number };
}

export interface LetterContext {
  provider: AIProvider;
  bank: FactBank;
  profile: CandidateProfileDto;
  useJudge?: boolean;
}

const RANGE: Record<LetterVariant, [number, number]> = { FULL: [210, 340], SHORT: [70, 130] };

const ANGLE: Record<LetterAngle, string> = {
  balanced: 'Balanced: a specific reason for this company, the strongest relevant proof, and a forward-looking close.',
  impact: 'Lead with the single most relevant measurable result from the facts, then connect it to what this team needs.',
  story: 'Open with a brief true moment from the candidate\'s work or a project that explains why this kind of work matters to them, then connect to the role.',
  concise: 'Plain and brisk. Fewer adjectives, shorter sentences, every line carries a fact.',
};

function seniority(profile: CandidateProfileDto): 'fresher' | 'mid' | 'senior' {
  const y = profile.experienceYears ?? 0;
  if (y < 1) return 'fresher';
  return y >= 8 ? 'senior' : 'mid';
}

const SENIORITY_GUIDE = {
  fresher: 'The candidate is early-career: lean on projects, internships, coursework and what they built; show learning speed and ownership. Do not pretend to have work experience they do not have.',
  mid: 'The candidate is mid-level: lead with what they shipped at work and the stack they used; show growing scope.',
  senior: 'The candidate is senior: lead with scope, decisions and outcomes at work (only what the facts state); keep it short and confident, no listing of tools.',
} as const;

const firstNameOf = (n?: string) => (n || '').trim().split(/\s+/)[0] || '';

export function salutationFor(recruiterName?: string): string {
  const first = firstNameOf(recruiterName);
  return first ? `Dear ${first},` : 'Dear Hiring Team,';
}

export function closingFor(profile: CandidateProfileDto): string {
  const sig = profile.preferences?.writing?.signature?.trim();
  return sig ? `Best regards,\n${sig}` : `Best regards,\n${profile.fullName}`;
}

function buildPrompt(input: CoverLetterInput, ctx: LetterContext, facts: ReturnType<typeof rankFacts>, extra: { critique?: string; previous?: string; matched: string[]; missing: string[]; mustHave: string[] }): string {
  const w = ctx.profile.preferences?.writing ?? {};
  const variant = input.variant ?? 'FULL';
  const [lo, hi] = RANGE[variant];
  const level = seniority(ctx.profile);
  const jd = input.jobDescription ? sanitizeUntrusted(input.jobDescription, 1800).text : '';
  return [
    'Write the BODY of a cover letter (no salutation, no sign-off) for this job application, as the candidate, in first person.',
    variant === 'FULL'
      ? `Structure (${lo}-${hi} words total, 3-4 short paragraphs): (1) a specific hook: one concrete reason this company/role interests the candidate, taken from the job description (a product, problem, stack or mission detail) - NOT generic praise; (2) proof: map the two or three most important job requirements to real work from FACTS, with the tool and the result when stated; (3) fit: what they would bring to the team in the first months, grounded in what they have actually done (no promises of results); (4) one-line close with a clear, confident next step.`
      : `Short cover note, ${lo}-${hi} words, 1-2 short paragraphs: why this role/company, the single most relevant real proof, one-line close.`,
    `Angle: ${ANGLE[input.angle ?? 'balanced']}`,
    `Career stage: ${SENIORITY_GUIDE[level]}`,
    `The letter must name the company "${input.company}" and the role "${input.jobTitle}" naturally at least once.`,
    'RULES: use ONLY the FACTS and CANDIDATE data. Never invent employers, tools, numbers, outcomes, awards or team sizes. If the job wants a skill the candidate lacks, do not mention it. Do not copy sentences from the job description. No clichés, no flattery, no "I am writing to apply" opener.',
    styleGuide(w.voice, { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting }),
    w.careerGoal ? `Candidate's own words about what they want next: ${JSON.stringify(w.careerGoal)}` : '',
    w.aboutMe ? `Candidate's own about-me: ${JSON.stringify(w.aboutMe)}` : '',
    input.note ? `Extra instruction from the candidate (follow it, never add false facts): ${JSON.stringify(sanitizeUntrusted(input.note, 400).text)}` : '',
    input.maxChars ? `Hard limit: at most ${input.maxChars} characters in total.` : '',
    `Job: ${JSON.stringify({ title: input.jobTitle, company: input.company })}`,
    extra.mustHave.length ? `Job's key requirements: ${JSON.stringify(extra.mustHave.slice(0, 10))}` : '',
    extra.matched.length ? `Requirements the candidate genuinely meets (use these): ${JSON.stringify(extra.matched.slice(0, 8))}` : '',
    extra.missing.length ? `Requirements the candidate does NOT list (never claim): ${JSON.stringify(extra.missing.slice(0, 8))}` : '',
    wrapUntrusted('job_description', jd, 2200),
    'CANDIDATE:',
    renderIdentity(ctx.bank, ctx.profile),
    'FACTS (each starts with its id):',
    renderFacts(facts),
    extra.previous && extra.critique ? `PREVIOUS DRAFT (rejected): ${JSON.stringify(extra.previous)}\nFix this: ${extra.critique}` : extra.critique ? `Fix this: ${extra.critique}` : '',
    'Return ONLY JSON: {"paragraphs": [string, ...]}',
  ]
    .filter(Boolean)
    .join('\n\n');
}

const sentences = (t: string) => t.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 20);
function sentenceOverlap(a: string, others: string[]): number {
  const mine = sentences(a);
  if (!mine.length || !others.length) return 0;
  const pool = others.flatMap(sentences).map((s) => new Set(tokenize(s)));
  let reused = 0;
  for (const s of mine) {
    const t = new Set(tokenize(s));
    if (pool.some((p) => {
      let i = 0;
      for (const x of t) if (p.has(x)) i++;
      return i / (t.size + p.size - i || 1) >= 0.7;
    })) reused++;
  }
  return reused / mine.length;
}

export async function writeCoverLetter(input: CoverLetterInput, ctx: LetterContext): Promise<CoverLetterOutput | null> {
  if (!ctx.provider.isConfigured() || ctx.provider.providerName === 'mock') return null;
  const variant = input.variant ?? 'FULL';
  const [lo, hi] = RANGE[variant];
  const kw = extractJdKeywords(input.jobDescription ?? '');
  const have = [...ctx.bank.skills];
  const matched = kw.mustHave.filter((k) => have.some((h) => sameSkill(h, k)));
  // "Never claim" covers nice-to-haves too: a skill the job lists and the candidate lacks must not appear in the letter.
  const missing = kw.all.filter((k) => !have.some((h) => sameSkill(h, k)));
  const target = [input.jobTitle, input.company, input.jobDescription?.slice(0, 1800)].filter(Boolean).join(' ');
  const level = seniority(ctx.profile);
  const facts = rankFacts(ctx.bank, target, {
    limit: variant === 'FULL' ? 8 : 4,
    perTypeLimit: { experience: level === 'fresher' ? 3 : 5, project: level === 'fresher' ? 4 : 2, achievement: 2, education: level === 'fresher' ? 2 : 0, certification: 1, summary: 0 },
  });
  const allowNames = [input.company, input.jobTitle, input.recruiterName, firstNameOf(input.recruiterName), ctx.profile.fullName].filter(Boolean) as string[];
  const salutation = salutationFor(input.recruiterName);
  const closing = closingFor(ctx.profile);
  let lastScore: number | undefined;

  const loop = await runQualityLoop<string[]>({
    maxAttempts: 3,
    minScore: ctx.useJudge ? 7 : undefined,
    generate: async (critique, previous) => {
      const prompt = buildPrompt(input, ctx, facts, { critique, previous: previous?.join('\n\n'), matched, missing, mustHave: kw.mustHave });
      const out = await ctx.provider.generateJson({
        system: 'You write honest, specific, human-sounding cover letters in the candidate\'s own voice. Use only the facts provided.',
        prompt,
        ...TASK_CONFIG.coverLetter,
      });
      const parsed = parseJsonLoose<{ paragraphs?: unknown; body?: unknown }>(out.data);
      const list = Array.isArray(parsed.paragraphs) ? parsed.paragraphs : typeof parsed.body === 'string' ? parsed.body.split(/\n{2,}/) : [];
      return list.map((p) => autoClean(String(p))).filter(Boolean);
    },
    evaluate: async (paras) => {
      const body = paras.join('\n\n');
      const hard: string[] = [];
      const soft: string[] = [];
      if (!body) return { hard: ['empty letter'], soft: [], critique: 'Return paragraphs.' };
      const wc = words(body);
      if (wc < lo * 0.85) hard.push(`too short (${wc} words, need ${lo}-${hi})`);
      if (wc > hi * 1.1) hard.push(`too long (${wc} words, max ${hi})`);
      if (input.maxChars && `${salutation}\n\n${body}\n\n${closing}`.length > input.maxChars) hard.push(`over ${input.maxChars} characters`);
      if (/\[[A-Za-z][A-Za-z ]{1,30}\]|\{\{/.test(body)) hard.push('contains a placeholder');
      if (!new RegExp(input.company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(body)) hard.push(`does not mention ${input.company}`);
      const g = checkGrounding(body, ctx.bank, { allowNames, contextText: input.jobDescription });
      for (const i of g.issues.filter((x) => x.severity === 'error')) hard.push(i.message);
      if (/^\s*(i am writing to|i would like to apply|please accept)/i.test(body)) soft.push('do not open with "I am writing to apply"');
      const hit = matched.filter((m) => new RegExp(m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(body)).length;
      if (variant === 'FULL' && matched.length >= 2 && hit < 2) soft.push('connect at least two of the job\'s requirements to your real experience');
      const style = checkStyle(body, { bannedPhrases: ctx.profile.preferences?.writing?.bannedPhrases, checkRhythm: wc > 60 });
      if (!style.ok) soft.push(styleCritique(style));
      const reuse = sentenceOverlap(body, input.recentLetters ?? []);
      if (reuse >= 0.4) soft.push('too similar to a previous letter; write it fresh for this job');
      let score: number | undefined;
      let judgeNote = '';
      if (ctx.useJudge && hard.length === 0) {
        const j = await judgeText(ctx.provider, { kind: 'coverLetter', text: body, jobContext: `${input.jobTitle} at ${input.company}. ${kw.mustHave.join(', ')}` });
        score = j?.score;
        judgeNote = j?.critique ?? '';
        lastScore = score;
      }
      const critique = [...hard.map((h) => `Problem: ${h}`), ...soft, judgeNote].filter(Boolean).join('. ');
      return { hard, soft, critique, score };
    },
  });

  if (!loop.result) return null;
  const paragraphs = loop.result;
  return {
    text: `${salutation}\n\n${paragraphs.join('\n\n')}\n\n${closing}`,
    paragraphs,
    variant,
    quality: { attempts: loop.trace.attempts, passed: true, issues: loop.trace.softIssues, score: lastScore },
  };
}
