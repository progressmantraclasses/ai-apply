/**
 * Answer Engine: classifies a form/screening question, answers it from structured data when possible,
 * and otherwise writes a grounded, human answer sized for the question type.
 */
import type { CandidatePreferences, CandidateProfileDto } from '@applypilot/shared-types';
import { sanitizeUntrusted, wrapUntrusted } from '../../common/ai-guard';
import type { AIProvider } from '../ai-provider';
import { type FactBank, rankFacts, renderFacts, renderIdentity } from './fact-bank';
import { checkGrounding } from './grounding';
import { autoClean, checkStyle, styleCritique, styleGuide } from './humanizer';
import { judgeText } from './judge';
import { TASK_CONFIG, parseJsonLoose, runQualityLoop, words } from './pipeline';
import { writeCoverLetter } from './cover-letter-engine';
import { extractJdKeywords } from './skills';

export type QuestionType =
  | 'file'
  | 'eeo'
  | 'yes_no'
  | 'numeric'
  | 'logistics'
  | 'identity'
  | 'motivation'
  | 'behavioral'
  | 'strengths'
  | 'technical'
  | 'cover_letter'
  | 'open_ended';

export interface QuestionInput {
  label: string;
  /** HTML-ish field type: text, textarea, select, radio, checkbox, number, file... */
  fieldType?: string;
  options?: string[];
  maxLength?: number;
}

const LONG_TYPES: QuestionType[] = ['motivation', 'behavioral', 'strengths', 'technical', 'cover_letter', 'open_ended'];
export const isLongType = (t: QuestionType) => LONG_TYPES.includes(t);

const YES_NO_OPTION = /^\s*(yes|no|y|n|true|false)\b/i;

export function classifyQuestion(q: QuestionInput): QuestionType {
  const label = (q.label || '').toLowerCase();
  const type = (q.fieldType || '').toLowerCase();
  const opts = q.options ?? [];

  if (type === 'file') return 'file';
  if (/\b(cover letter|covering letter|cover note|letter of (interest|motivation)|motivation letter)\b/.test(label)) return 'cover_letter';
  if (/\b(gender|race|ethnic|veteran|disabilit|pronoun|sexual orientation|hispanic|latino|lgbt|transgender)\b/.test(label)) return 'eeo';
  if (opts.length >= 2 && opts.length <= 4 && opts.some((o) => YES_NO_OPTION.test(o))) return 'yes_no';
  if (/\b(salary|ctc|compensation|pay expectation|notice period|start date|earliest|when can you (start|join)|availability|available to start)\b/.test(label)) return 'logistics';
  if (/\bhow many years\b|\byears of (?:relevant |total |work |professional )?experience\b|^number of /.test(label) || type === 'number') return 'numeric';
  if (/^(are|do|will|have|can|would|is|did) (you|your)\b/.test(label) && opts.length === 0 && type !== 'textarea') return 'yes_no';
  if (/\b(first name|last name|full name|your name|email|phone|mobile|linkedin|github|portfolio|website|city|address|pincode|zip|postal|country|location)\b/.test(label) && type !== 'textarea')
    return 'identity';
  if (/\bwhy\b.*\b(us|this (company|role|position|job|team)|want to (join|work)|interested|apply|our)\b|what (attracts|excites|interests|draws) you|why are you (a good )?fit/.test(label)) return 'motivation';
  if (/\b(tell (us|me) about a time|describe a (time|situation|project|challenge)|give (us )?an example|biggest challenge|conflict|failure|mistake you|situation where|proudest)\b/.test(label)) return 'behavioral';
  if (/\b(strengths?|weakness(es)?|greatest|areas? (of|for) improvement)\b/.test(label)) return 'strengths';
  if (/\b(experience (with|in)|proficien|familiar|tell us about your (experience|background|skills)|technical skills|tech stack)\b/.test(label)) return 'technical';
  if (type === 'textarea' || (q.maxLength ?? 0) > 200) return 'open_ended';
  return 'identity';
}

/** Picks the option that starts with Yes or No (handles "Yes, I will require sponsorship"). */
export function pickYesNo(options: string[], yes: boolean): string | null {
  const want = yes ? /^\s*(yes|y|true)\b/i : /^\s*(no|n|false)\b/i;
  return options.find((o) => want.test(o)) ?? null;
}

const pick = (options: string[] | undefined, ...preferred: RegExp[]): string | null => {
  for (const re of preferred) {
    const hit = options?.find((o) => re.test(o));
    if (hit) return hit;
  }
  return null;
};

export interface StructuredAnswer {
  answer: string | null;
  source: 'structured' | 'missing';
  missing?: string;
}

/** Answers screening questions from structured profile data. Never guesses: missing data -> `missing`. */
export function resolveStructured(
  type: QuestionType,
  q: QuestionInput,
  profile: Pick<CandidateProfileDto, 'expectedSalary' | 'noticePeriod' | 'experienceYears' | 'preferences'>,
): StructuredAnswer | null {
  const label = (q.label || '').toLowerCase();
  const prefs: CandidatePreferences = profile.preferences ?? {};
  const sc = prefs.screening ?? {};
  const opts = q.options ?? [];
  const yn = (val: 'yes' | 'no' | undefined, what: string): StructuredAnswer => {
    if (!val) return { answer: null, source: 'missing', missing: what };
    if (opts.length) {
      const o = pickYesNo(opts, val === 'yes');
      return o ? { answer: o, source: 'structured' } : { answer: null, source: 'missing', missing: what };
    }
    return { answer: val === 'yes' ? 'Yes' : 'No', source: 'structured' };
  };

  if (type === 'eeo') {
    // Default is to decline; never infer someone's demographics.
    const decline = pick(opts, /prefer not|decline|do not wish|don'?t wish|not to (say|answer|disclose)/i);
    return decline ? { answer: decline, source: 'structured' } : { answer: null, source: 'missing', missing: 'EEO question: answer it yourself' };
  }

  if (type === 'yes_no' || type === 'identity') {
    if (/sponsor/.test(label)) return yn(sc.requiresSponsorship, 'visa sponsorship requirement');
    if (/(authori[sz]ed|legally (eligible|allowed)|right to work|eligible to work|work authori)/.test(label)) return yn(sc.authorizedToWork, 'work authorization');
    if (/relocat/.test(label)) return yn(sc.willingToRelocate, 'willingness to relocate');
    if (/\b(remote|hybrid|on-?site|in[- ]office|work from (the )?office)\b/.test(label) && sc.remotePreference) {
      const wantsOffice = /(on-?site|in[- ]office|work from (the )?office)/.test(label);
      const wantsRemote = /remote/.test(label);
      const ok =
        sc.remotePreference === 'flexible' ||
        (wantsOffice && (sc.remotePreference === 'onsite' || sc.remotePreference === 'hybrid')) ||
        (wantsRemote && (sc.remotePreference === 'remote' || sc.remotePreference === 'hybrid'));
      return yn(ok ? 'yes' : 'no', 'work mode preference');
    }
  }

  if (type === 'logistics') {
    if (/notice/.test(label)) return profile.noticePeriod ? { answer: profile.noticePeriod, source: 'structured' } : { answer: null, source: 'missing', missing: 'notice period' };
    if (/(start date|earliest|when can you (start|join)|available to start|availability)/.test(label))
      return sc.earliestStartDate
        ? { answer: sc.earliestStartDate, source: 'structured' }
        : profile.noticePeriod
          ? { answer: `After my notice period (${profile.noticePeriod})`, source: 'structured' }
          : { answer: null, source: 'missing', missing: 'earliest start date' };
    if (/(salary|ctc|compensation|pay)/.test(label)) {
      if (sc.salaryMin != null || sc.salaryMax != null) {
        const cur = sc.salaryCurrency ? `${sc.salaryCurrency} ` : '';
        const range = sc.salaryMin != null && sc.salaryMax != null ? `${cur}${sc.salaryMin}-${sc.salaryMax}` : `${cur}${sc.salaryMin ?? sc.salaryMax}`;
        return { answer: range, source: 'structured' };
      }
      return profile.expectedSalary ? { answer: profile.expectedSalary, source: 'structured' } : { answer: null, source: 'missing', missing: 'expected salary' };
    }
  }

  if (type === 'numeric' && /years/.test(label) && !/(internship)/.test(label)) {
    return profile.experienceYears != null ? { answer: String(Math.round(profile.experienceYears * 10) / 10).replace(/\.0$/, ''), source: 'structured' } : { answer: null, source: 'missing', missing: 'years of experience' };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------

interface LengthSpec {
  min: number;
  max: number;
  note: string;
}

export function lengthFor(type: QuestionType, q: QuestionInput): LengthSpec {
  const cap = q.maxLength && q.maxLength > 0 ? q.maxLength : undefined;
  const short = (q.fieldType || '').toLowerCase() !== 'textarea' && (cap ?? 9999) <= 200;
  if (short) return { min: 3, max: Math.max(8, Math.floor((cap ?? 200) / 6)), note: 'One or two short sentences.' };
  switch (type) {
    case 'motivation':
      return { min: 70, max: 150, note: 'About 90-130 words: one specific reason this company/role, then one matching real achievement.' };
    case 'behavioral':
      return { min: 110, max: 210, note: 'About 130-190 words using situation, what you did, and the real outcome (STAR). Use ONE real experience or project.' };
    case 'strengths':
      return { min: 45, max: 120, note: 'About 60-100 words. Be honest; for a weakness show what you do about it.' };
    case 'technical':
      return { min: 45, max: 140, note: 'About 60-120 words naming real tools, projects and years.' };
    default:
      return { min: 50, max: 160, note: 'About 70-140 words, direct and specific.' };
  }
}

const TYPE_GUIDE: Partial<Record<QuestionType, string>> = {
  motivation:
    'Why this company/role: open with ONE specific reason drawn from the job description or company context (a product, problem, stack or mission detail), connect it to ONE real project or experience of the candidate, and close with what they want to contribute. No flattery.',
  behavioral:
    'Use STAR in flowing prose (not labelled): the situation in one sentence, what the candidate personally did, and the real outcome. Use only a real experience or project from the facts; if the outcome has no number, do not invent one.',
  strengths:
    'Name one or two real strengths that the facts demonstrate (with a concrete example). For weaknesses, choose a real, non-critical one and say what the candidate does about it. Honest, not a disguised brag.',
  technical:
    'List the real tools and where they were used (project or role), with duration only if the facts give it. No inflated seniority.',
  open_ended: 'Answer the question directly in the first sentence, then support it with one concrete, real detail.',
};

export interface JobContext {
  title?: string;
  company?: string;
  description?: string;
}

export interface AnswerResult {
  answer: string | null;
  type: QuestionType;
  source: 'structured' | 'llm' | 'fallback' | 'skipped';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  requiresUserInput: boolean;
  missingInformation: string[];
  groundedFactIds: string[];
  /** When no answer could be produced: bullet suggestions the user can write from. */
  outline?: string[];
  quality?: { attempts: number; passed: boolean; issues: string[]; score?: number };
}

export interface AnswerContext {
  provider: AIProvider;
  bank: FactBank;
  profile: CandidateProfileDto;
  job?: JobContext;
  /** Recent answers the user already approved/sent; used to avoid repeating the same opener. */
  recentAnswers?: string[];
  /** Approved answers to similar questions (Answer Bank); adapted, not copied. */
  similarApproved?: Array<{ question: string; answer: string }>;
  useJudge?: boolean;
}

const jdBrief = (job?: JobContext): string => {
  if (!job?.description) return '';
  const k = extractJdKeywords(job.description);
  const top = k.mustHave.slice(0, 10).join(', ');
  const body = sanitizeUntrusted(job.description, 1200).text;
  return [top ? `Key requirements: ${top}` : '', `Excerpt: ${body}`].filter(Boolean).join('\n');
};

function buildLongPrompt(type: QuestionType, q: QuestionInput, ctx: AnswerContext, spec: LengthSpec, critique?: string, previous?: string) {
  const prefs = ctx.profile.preferences ?? {};
  const w = prefs.writing ?? {};
  const target = [ctx.job?.title, ctx.job?.company, ctx.job?.description?.slice(0, 1500), q.label].filter(Boolean).join(' ');
  const facts = rankFacts(ctx.bank, target, { limit: 9, perTypeLimit: { experience: 5, project: 3, education: 1, certification: 1, achievement: 2, summary: 1 } });
  const prompt = [
    `Question: ${JSON.stringify(sanitizeUntrusted(q.label, 600).text)}`,
    `Question type: ${type}. ${TYPE_GUIDE[type] ?? ''}`,
    `Length: ${spec.note} Hard limit ${spec.min}-${spec.max} words${q.maxLength ? `, at most ${q.maxLength} characters` : ''}.`,
    ctx.job?.title || ctx.job?.company ? `Applying to: ${[ctx.job?.title, ctx.job?.company].filter(Boolean).join(' at ')}` : '',
    wrapUntrusted('job_description', jdBrief(ctx.job), 1800),
    w.careerGoal && type === 'motivation' ? `Candidate's own words about what they want next: ${JSON.stringify(w.careerGoal)}` : '',
    w.aboutMe ? `Candidate about-me (own words): ${JSON.stringify(w.aboutMe)}` : '',
    'CANDIDATE (verified):',
    renderIdentity(ctx.bank, ctx.profile),
    'FACTS (cite only these; each line starts with its id):',
    renderFacts(facts),
    ctx.similarApproved?.length
      ? `PREVIOUSLY APPROVED ANSWERS to similar questions (adapt the substance to THIS job, never copy sentences verbatim):\n${ctx.similarApproved
          .slice(0, 2)
          .map((a, i) => `${i + 1}. Q: ${a.question.slice(0, 200)}\n   A: ${a.answer.slice(0, 900)}`)
          .join('\n')}`
      : '',
    styleGuide(w.voice, { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting }),
    previous && critique ? `PREVIOUS DRAFT (rejected): ${JSON.stringify(previous)}\nFix this: ${critique}` : critique ? `Fix this: ${critique}` : '',
    'RULES: use ONLY the facts above. Never invent employers, tools, numbers, outcomes or team sizes. If the facts cannot answer the question, set "answer" to null and explain in "missing".',
    'Return ONLY JSON: {"answer": string|null, "usedFacts": ["f1","f2"], "missing": string[]}',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { prompt, facts };
}

/** Public entry: answer one question end to end. */
export async function answerQuestion(q: QuestionInput, ctx: AnswerContext): Promise<AnswerResult> {
  const type = classifyQuestion(q);
  const base: AnswerResult = { answer: null, type, source: 'skipped', confidence: 'LOW', requiresUserInput: false, missingInformation: [], groundedFactIds: [] };

  if (type === 'file') return base;

  const structured = resolveStructured(type, q, ctx.profile);
  if (structured) {
    return structured.answer
      ? { ...base, answer: structured.answer, source: 'structured', confidence: 'HIGH' }
      : { ...base, requiresUserInput: true, missingInformation: [structured.missing ?? q.label] };
  }
  // Identity/contact and short numeric fields are handled by rule-based autofill; do not spend an LLM call.
  if (type === 'identity' || type === 'numeric' || type === 'yes_no' || type === 'logistics') {
    return { ...base, requiresUserInput: type !== 'identity', missingInformation: type === 'identity' ? [] : [q.label] };
  }

  if (type === 'cover_letter') {
    const limit = q.maxLength && q.maxLength > 0 ? q.maxLength : undefined;
    const letter = await writeCoverLetter(
      {
        company: ctx.job?.company || 'the company',
        jobTitle: ctx.job?.title || 'this role',
        jobDescription: ctx.job?.description,
        variant: limit && limit < 1800 ? 'SHORT' : 'FULL',
        maxChars: limit,
        recentLetters: ctx.recentAnswers,
      },
      { provider: ctx.provider, bank: ctx.bank, profile: ctx.profile, useJudge: ctx.useJudge },
    ).catch(() => null);
    if (letter) {
      return {
        ...base,
        answer: letter.text,
        source: 'llm',
        confidence: letter.quality.issues.length ? 'MEDIUM' : 'HIGH',
        quality: letter.quality,
      };
    }
    return { ...base, source: 'fallback', requiresUserInput: true, missingInformation: ['Could not write a fully grounded cover letter; generate one in Cover Letters and review it'] };
  }

  const spec = lengthFor(type, q);
  const outlineFacts = rankFacts(ctx.bank, `${ctx.job?.title ?? ''} ${q.label}`, { limit: 3 });
  const outline = outlineFacts.map((f) => `${f.title}: ${f.text.slice(0, 140)}`);

  if (!ctx.provider.isConfigured() || ctx.provider.providerName === 'mock') {
    return { ...base, source: 'fallback', requiresUserInput: true, missingInformation: ['An AI key is needed to draft this answer'], outline };
  }

  const allowNames = [ctx.job?.company, ctx.job?.title].filter(Boolean) as string[];
  let usedFacts: string[] = [];
  let lastScore: number | undefined;

  const loop = await runQualityLoop<string | null>({
    maxAttempts: 2,
    minScore: ctx.useJudge ? 7 : undefined,
    generate: async (critique, previous) => {
      const { prompt } = buildLongPrompt(type, q, ctx, spec, critique, previous ?? undefined);
      const cfg = spec.max <= 40 ? TASK_CONFIG.shortAnswer : TASK_CONFIG.longAnswer;
      const out = await ctx.provider.generateJson({
        system: 'You write honest, specific job-application answers in the candidate\'s voice. Use only the facts provided.',
        prompt,
        ...cfg,
      });
      const parsed = parseJsonLoose<{ answer?: unknown; usedFacts?: unknown }>(out.data);
      usedFacts = Array.isArray(parsed.usedFacts) ? parsed.usedFacts.map(String).filter((id) => /^f\d+$/.test(id)) : [];
      return typeof parsed.answer === 'string' && parsed.answer.trim() ? autoClean(parsed.answer) : null;
    },
    evaluate: async (draft) => {
      if (draft == null) return { hard: ['no answer produced'], soft: [], critique: 'Answer the question using the facts, or return null with what is missing.' };
      const hard: string[] = [];
      const soft: string[] = [];
      const wc = words(draft);
      if (wc < spec.min) hard.push(`too short (${wc} words, need ${spec.min}-${spec.max})`);
      if (wc > spec.max * 1.15) hard.push(`too long (${wc} words, max ${spec.max})`);
      if (q.maxLength && draft.length > q.maxLength) hard.push(`over ${q.maxLength} characters`);
      if (/\[[A-Za-z][A-Za-z ]{1,30}\]/.test(draft)) hard.push('contains a [placeholder]');
      const g = checkGrounding(draft, ctx.bank, { allowNames, contextText: ctx.job?.description });
      for (const i of g.issues.filter((x) => x.severity === 'error')) hard.push(i.message);
      const style = checkStyle(draft, { bannedPhrases: ctx.profile.preferences?.writing?.bannedPhrases, recentMessages: ctx.recentAnswers, checkRhythm: wc > 60 });
      const styleNote = styleCritique(style);
      if (!style.ok) soft.push(styleNote);
      let score: number | undefined;
      let judgeNote = '';
      if (ctx.useJudge && hard.length === 0) {
        const j = await judgeText(ctx.provider, { kind: 'answer', text: draft, jobContext: `${ctx.job?.title ?? ''} ${ctx.job?.company ?? ''} Question: ${q.label}` });
        score = j?.score;
        judgeNote = j?.critique ?? '';
        lastScore = score;
      }
      const critique = [...hard.map((h) => `Problem: ${h}`), styleNote, judgeNote].filter(Boolean).join('. ');
      return { hard, soft, critique, score };
    },
  });

  if (!loop.result) {
    return {
      ...base,
      source: 'fallback',
      requiresUserInput: true,
      missingInformation: loop.trace.hardIssues.length ? ['Could not write a fully grounded answer; please review'] : ['No answer'],
      outline,
      quality: { attempts: loop.trace.attempts, passed: false, issues: loop.trace.hardIssues },
    };
  }
  const confidence: AnswerResult['confidence'] = loop.trace.softIssues.length ? 'MEDIUM' : (lastScore ?? 8) >= 8 ? 'HIGH' : 'MEDIUM';
  return {
    ...base,
    answer: loop.result,
    source: 'llm',
    confidence,
    groundedFactIds: usedFacts,
    quality: { attempts: loop.trace.attempts, passed: true, issues: loop.trace.softIssues, score: lastScore },
  };
}

/** Validates a value chosen for a field with options: must be one of the options (case-insensitive) or null. */
export function validateOption(value: string | null | undefined, options?: string[]): string | null {
  if (value == null || value === '') return null;
  if (!options?.length) return value;
  const exact = options.find((o) => o === value);
  if (exact) return exact;
  const ci = options.find((o) => o.trim().toLowerCase() === String(value).trim().toLowerCase());
  return ci ?? null;
}
