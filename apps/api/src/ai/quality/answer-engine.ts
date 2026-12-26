/**
 * Answer Engine: classifies a form/screening question, answers it from structured data when possible,
 * and otherwise writes a grounded, human answer sized for the question type.
 */
import { createHash } from 'crypto';
import { type QuestionInput, type QuestionType, classifyQuestion, isLongType, resolveField } from '@applypilot/ats-adapters';
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { sanitizeUntrusted, wrapUntrusted } from '../../common/ai-guard';
import type { AIProvider } from '../ai-provider';
import { normalizeQuestion } from './answer-bank';
import { type FactBank, rankFacts, renderFacts, renderIdentity, tokenize } from './fact-bank';
import { checkGrounding, removeInvented } from './grounding';
import { autoClean, checkStyle, styleCritique, styleGuide } from './humanizer';
import { judgeText } from './judge';
import { TASK_CONFIG, parseJsonLoose, runQualityLoop, words } from './pipeline';
import { writeCoverLetter } from './cover-letter-engine';
import { compactJd, jobKeywords } from './jd-brief';

/** Classification and saved-data answers live in the shared package, so the page can use them without a request. */
export {
  type QuestionInput,
  type QuestionType,
  type StructuredAnswer,
  classifyQuestion,
  isLongType,
  pickYesNo,
  resolveField,
  resolveFields,
  resolveStructured,
  validateOption,
} from '@applypilot/ats-adapters';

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

/** Asking for 130 words about one line of evidence forces a model to make things up, so thin facts get a shorter target. */
export function fitLengthToFacts(spec: LengthSpec, bank: FactBank): LengthSpec {
  const evidence = bank.facts.filter((f) => f.type !== 'education' && f.type !== 'summary').reduce((n, f) => n + words(f.text), 0);
  if (evidence >= 120 || spec.min < 45) return spec;
  const min = Math.round(spec.min * 0.45);
  const max = Math.round(spec.max * 0.7);
  return { min, max, note: `${spec.note.replace(/^About [\d-]+ words/, `About ${Math.round(min * 1.3)}-${Math.round(max * 0.8)} words`)} The candidate gave few details, so keep it short.` };
}

const TYPE_GUIDE: Partial<Record<QuestionType, string>> = {
  motivation:
    'Why this company/role: open with ONE specific reason drawn from the job description or company context (a product, problem, stack or mission detail), connect it to ONE real project or experience of the candidate, and close with what they want to contribute. No flattery.',
  behavioral:
    'Use STAR in flowing prose (not labelled): where it happened, what the candidate personally did, and the outcome. Use only a real experience or project from the facts. Give a background problem, a step or an outcome ONLY if the facts state it; otherwise leave that part out.',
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
  source: 'structured' | 'answer_bank' | 'llm' | 'fallback' | 'skipped';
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
  similarApproved?: Array<{ question: string; answer: string; companyName?: string | null }>;
  useJudge?: boolean;
  /** Raw text of the selected resume; used only when it could not be parsed into facts. */
  resumeText?: string | null;
  /** Reuse a recent checked answer to the same prompt (form filling). Leave off where the user asks for a new draft. */
  useCache?: boolean;
}

/** A draft written together with other questions of the same form; it still goes through every check. */
export interface FirstDraft {
  answer: string | null;
  usedFacts: string[];
}

const jdBrief = (job?: JobContext): string => {
  if (!job?.description) return '';
  const top = jobKeywords(job.description).mustHave.slice(0, 10).join(', ');
  return [top ? `Key requirements: ${top}` : '', `Excerpt: ${compactJd(sanitizeUntrusted(job.description, 12000).text, 1500)}`].filter(Boolean).join('\n');
};

/** Pay and notice details go into a prompt only when the question itself asks for them. */
function askedPrivateFacts(label: string, profile: CandidateProfileDto): string {
  const lines = [
    /\b(salary|ctc|compensation|pay|package)\b/i.test(label) && profile.expectedSalary ? `Expected salary: ${profile.expectedSalary}` : '',
    /\b(notice|availability|available|join|start date)\b/i.test(label) && profile.noticePeriod ? `Notice period: ${profile.noticePeriod}` : '',
    /\brelocat/i.test(label) && profile.preferences?.screening?.willingToRelocate ? `Willing to relocate: ${profile.preferences.screening.willingToRelocate}` : '',
  ].filter(Boolean);
  return lines.length ? `ASKED FOR IN THE QUESTION:\n${lines.join('\n')}` : '';
}

/** Contact lines do not help an answer; keep them out of the prompt. */
const resumeExcerpt = (text?: string | null, maxChars = 3000): string =>
  sanitizeUntrusted(
    (text || '')
      .split(/\r?\n/)
      .filter(
        (l) =>
          !/@|\+?\d[\d\s-]{8,}|\b(address|date of birth|dob|gender|marital|passport|aadhaa?r|pan\s*(?:no|card)|salary|expected\s*salary|current\s*salary|ctc|notice\s*period)\b/i.test(
            l,
          ),
      )
      .join('\n'),
    maxChars,
  ).text;

/** The candidate block shared by every AI call of the form: facts ranked for this job, plus a compact resume excerpt for details not parsed into structured fields. */
export function candidateBlock(ctx: AnswerContext, questions: string[], limit = 9): string {
  const target = [ctx.job?.title, ctx.job?.company, compactJd(ctx.job?.description, 1500), ...questions].filter(Boolean).join(' ');
  const facts = rankFacts(ctx.bank, target, { limit, perTypeLimit: { experience: 5, project: 3, education: 1, certification: 1, achievement: 2, summary: 1 } });
  const excerpt = ctx.resumeText ? resumeExcerpt(ctx.resumeText, ctx.bank.facts.length < 4 ? 3000 : 2200) : '';
  return [
    `CANDIDATE (verified):\n${renderIdentity(ctx.bank, ctx.profile)}`,
    `FACTS (cite only these; each line starts with its id):\n${renderFacts(facts)}`,
    excerpt ? `RESUME TEXT (verified):\n${excerpt}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function ownWords(types: QuestionType[], ctx: AnswerContext): string {
  const w = ctx.profile.preferences?.writing ?? {};
  const why = types.includes('motivation');
  return [
    w.careerGoal && why ? `Candidate's own words about what they want next: ${JSON.stringify(w.careerGoal)}` : '',
    w.industriesOfInterest?.length && why ? `Industries the candidate is interested in: ${w.industriesOfInterest.slice(0, 5).join(', ')}` : '',
    w.headline ? `Candidate headline (own words): ${JSON.stringify(w.headline)}` : '',
    w.aboutMe ? `Candidate about-me (own words): ${JSON.stringify(w.aboutMe)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const jobBlock = (ctx: AnswerContext): string =>
  [
    ctx.job?.title || ctx.job?.company ? `Applying to: ${[ctx.job?.title, ctx.job?.company].filter(Boolean).join(' at ')}` : '',
    wrapUntrusted('job_description', jdBrief(ctx.job), 1900),
  ]
    .filter(Boolean)
    .join('\n');

const LONG_RULES =
  'RULES: use ONLY the facts above. Never invent employers, tools, numbers, outcomes or team sizes. Never add steps, causes, techniques, features or results that the facts do not state, even plausible ones. If the facts are thin, write a shorter answer instead of padding it. If the facts cannot answer the question, set "answer" to null and explain in "missing".';

function buildLongPrompt(type: QuestionType, q: QuestionInput, ctx: AnswerContext, spec: LengthSpec, critique?: string, previous?: string): string {
  const w = ctx.profile.preferences?.writing ?? {};
  return [
    `Question: ${JSON.stringify(sanitizeUntrusted(q.label, 600).text)}`,
    `Question type: ${type}. ${TYPE_GUIDE[type] ?? ''}`,
    `Length: ${spec.note} Hard limit ${spec.min}-${spec.max} words${q.maxLength ? `, at most ${q.maxLength} characters` : ''}.`,
    jobBlock(ctx),
    ownWords([type], ctx),
    askedPrivateFacts(q.label, ctx.profile),
    candidateBlock(ctx, [q.label]),
    ctx.similarApproved?.length
      ? `PREVIOUSLY APPROVED ANSWERS to similar questions (adapt the substance to THIS job, never copy sentences verbatim):\n${ctx.similarApproved
          .slice(0, 2)
          .map((a, i) => `${i + 1}. Q: ${a.question.slice(0, 200)}\n   A: ${a.answer.slice(0, 900)}`)
          .join('\n')}`
      : '',
    styleGuide(w.voice, { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting }),
    previous && critique ? `PREVIOUS DRAFT (rejected): ${JSON.stringify(previous)}\nFix this: ${critique}` : critique ? `Fix this: ${critique}` : '',
    LONG_RULES,
    'Return ONLY JSON: {"answer": string|null, "usedFacts": ["f1","f2"], "missing": string[]}',
  ]
    .filter(Boolean)
    .join('\n\n');
}

const LONG_SYSTEM = 'You write honest, specific job-application answers in the candidate\'s voice. Use only the facts provided.';

const readDraft = (raw: { answer?: unknown; usedFacts?: unknown } | null | undefined): FirstDraft => ({
  answer: typeof raw?.answer === 'string' && raw.answer.trim() ? autoClean(raw.answer) : null,
  usedFacts: Array.isArray(raw?.usedFacts) ? raw.usedFacts.map(String).filter((id) => /^f\d+$/.test(id)) : [],
});

/**
 * Drafts several long answers of one form in a single call, so the job and the facts are sent once and the answers
 * do not tell the same story twice. Questions without a usable draft are simply absent from the result.
 */
export async function draftTogether(items: Array<{ id: string; q: QuestionInput; similar?: AnswerContext['similarApproved'] }>, ctx: AnswerContext): Promise<Map<string, FirstDraft>> {
  const w = ctx.profile.preferences?.writing ?? {};
  const types = items.map((i) => classifyQuestion(i.q));
  const prompt = [
    'Answer each application question below. Every answer stands on its own and uses a DIFFERENT main example where the facts allow it.',
    `QUESTIONS:\n${items
      .map(({ id, q, similar }, i) => {
        const spec = fitLengthToFacts(lengthFor(types[i], q), ctx.bank);
        return [
          `(${id}) ${JSON.stringify(sanitizeUntrusted(q.label, 600).text)}`,
          `   Type: ${types[i]}. ${TYPE_GUIDE[types[i]] ?? ''}`,
          `   Length: ${spec.note} Hard limit ${spec.min}-${spec.max} words${q.maxLength ? `, at most ${q.maxLength} characters` : ''}.`,
          similar?.length ? `   Approved earlier for a similar question (adapt, do not copy): ${JSON.stringify(similar[0].answer.slice(0, 700))}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      })
      .join('\n')}`,
    jobBlock(ctx),
    ownWords(types, ctx),
    askedPrivateFacts(items.map((i) => i.q.label).join(' '), ctx.profile),
    candidateBlock(ctx, items.map((i) => i.q.label), 12),
    styleGuide(w.voice, { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting }),
    LONG_RULES,
    'Return ONLY JSON: {"answers": {"<question id>": {"answer": string|null, "usedFacts": ["f1"]}}}',
  ]
    .filter(Boolean)
    .join('\n\n');
  const out = await ctx.provider.generateJson({
    system: LONG_SYSTEM,
    prompt,
    ...TASK_CONFIG.longAnswer,
    maxTokens: Math.min(4000, 300 + items.length * 500),
  });
  const parsed = parseJsonLoose<{ answers?: Record<string, { answer?: unknown; usedFacts?: unknown }> }>(out.data);
  const drafts = new Map<string, FirstDraft>();
  for (const { id } of items) {
    const d = readDraft(parsed?.answers?.[id]);
    if (d.answer) drafts.set(id, d);
  }
  return drafts;
}

// ---- reuse ------------------------------------------------------------------------------------------------------

const CACHE_TTL_MS = 15 * 60_000;
const CACHE_MAX = 300;
const answerCache = new Map<string, { at: number; result: AnswerResult }>();

/** The prompt holds the question, the job and every fact used, so a profile or job change is a new key by itself. */
const cacheKey = (ctx: AnswerContext, prompt: string): string =>
  createHash('sha256').update([ctx.profile.userId, ctx.profile.id, ctx.provider.providerName, ctx.provider.modelName, prompt].join('\u0000')).digest('hex');

/** Drops every remembered answer (tests). */
export const clearAnswerCache = (): void => answerCache.clear();

function readCache(key: string): AnswerResult | null {
  const hit = answerCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    answerCache.delete(key);
    return null;
  }
  return hit.result;
}

function writeCache(key: string, result: AnswerResult): void {
  if (answerCache.size >= CACHE_MAX) answerCache.delete(answerCache.keys().next().value as string);
  answerCache.set(key, { at: Date.now(), result });
}

/**
 * An approved answer to the same question can be used as it is: for the same company always, for another company only
 * when the question is not about the company and the text does not name the old one.
 */
function approvedAsIs(type: QuestionType, q: QuestionInput, ctx: AnswerContext): string | null {
  const company = ctx.job?.company?.trim().toLowerCase();
  const asked = normalizeQuestion(q.label, ctx.job?.company);
  for (const a of ctx.similarApproved ?? []) {
    if (normalizeQuestion(a.question, a.companyName ?? ctx.job?.company) !== asked) continue;
    if (q.maxLength && a.answer.length > q.maxLength) continue;
    const old = a.companyName?.trim().toLowerCase();
    if (company && old === company) return a.answer;
    if (type === 'behavioral' || type === 'strengths' || type === 'technical') {
      if (old && !a.answer.toLowerCase().includes(old)) return a.answer;
    }
  }
  return null;
}

/** True when `answerQuestion` can answer without a model call (approved before, or drafted minutes ago). */
export function hasReadyAnswer(q: QuestionInput, ctx: AnswerContext): boolean {
  const type = classifyQuestion(q);
  return Boolean(approvedAsIs(type, q, ctx) || (ctx.useCache && readCache(cacheKey(ctx, buildLongPrompt(type, q, ctx, lengthFor(type, q))))));
}

/** A "why us" answer that names neither the company nor anything from its job description fits every company. */
function ignoresTheJob(type: QuestionType, draft: string, job?: JobContext): boolean {
  if (type !== 'motivation' || (!job?.company && !job?.description)) return false;
  const low = draft.toLowerCase();
  if (job.company && low.includes(job.company.toLowerCase())) return false;
  const said = new Set(tokenize(draft));
  return tokenize(compactJd(job.description, 1500)).filter((t) => t.length > 4 && said.has(t)).length < 2;
}

/** Public entry: answer one question end to end. */
export async function answerQuestion(q: QuestionInput, ctx: AnswerContext, firstDraft?: FirstDraft): Promise<AnswerResult> {
  const type = classifyQuestion(q);
  const base: AnswerResult = { answer: null, type, source: 'skipped', confidence: 'LOW', requiresUserInput: false, missingInformation: [], groundedFactIds: [] };

  if (type === 'file') return base;

  if (!isLongType(type)) {
    const known = resolveField(q, ctx.profile);
    if (known.answer) return { ...base, answer: known.answer, source: 'structured', confidence: known.confidence ?? 'HIGH' };
    return { ...base, requiresUserInput: true, missingInformation: [known.missing ?? q.label] };
  }

  const approved = approvedAsIs(type, q, ctx);
  if (approved && checkGrounding(approved, ctx.bank, { allowNames: [ctx.job?.company, ctx.job?.title].filter(Boolean) as string[], contextText: ctx.job?.description }).ok) {
    return { ...base, answer: approved, source: 'answer_bank', confidence: 'HIGH' };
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

  const spec = fitLengthToFacts(lengthFor(type, q), ctx.bank);
  const outlineFacts = rankFacts(ctx.bank, `${ctx.job?.title ?? ''} ${q.label}`, { limit: 3 });
  const outline = outlineFacts.map((f) => `${f.title}: ${f.text.slice(0, 140)}`);

  if (!ctx.provider.isConfigured() || ctx.provider.providerName === 'mock') {
    return { ...base, source: 'fallback', requiresUserInput: true, missingInformation: ['An AI key is needed to draft this answer'], outline };
  }

  const key = ctx.useCache ? cacheKey(ctx, buildLongPrompt(type, q, ctx, spec)) : null;
  const cached = key ? readCache(key) : null;
  if (cached) return cached;

  const allowNames = [ctx.job?.company, ctx.job?.title].filter(Boolean) as string[];
  let usedFacts: string[] = [];
  let lastScore: number | undefined;
  let tries = 0;

  const own = [ctx.profile.preferences?.writing?.aboutMe, ctx.profile.preferences?.writing?.careerGoal, ...(ctx.similarApproved ?? []).map((a) => a.answer), q.label].filter(Boolean).join(' ');
  const honest = (text: string) => removeInvented(text, ctx.bank, { contextText: ctx.job?.description, companyNames: ctx.job?.company ? [ctx.job.company] : [], ownWords: own });

  const loop = await runQualityLoop<string | null>({
    maxAttempts: 2,
    minScore: ctx.useJudge ? 7 : undefined,
    generate: async (critique, previous) => {
      let draft = !critique && firstDraft ? firstDraft : null;
      if (!draft) {
        const cfg = spec.max <= 40 ? TASK_CONFIG.shortAnswer : TASK_CONFIG.longAnswer;
        const out = await ctx.provider.generateJson({ system: LONG_SYSTEM, prompt: buildLongPrompt(type, q, ctx, spec, critique, previous ?? undefined), ...cfg });
        draft = readDraft(parseJsonLoose<{ answer?: unknown; usedFacts?: unknown }>(out.data));
      }
      usedFacts = draft.usedFacts;
      return draft.answer;
    },
    evaluate: async (raw) => {
      // Cut invented details first; only ask again when too little is left.
      const draft = raw == null ? null : honest(raw);
      tries += 1;
      if (draft == null) return { hard: ['no answer produced'], soft: [], critique: 'Answer the question using the facts, or return null with what is missing.' };
      const hard: string[] = [];
      const soft: string[] = [];
      const wc = words(draft);
      // After one rewrite a short true answer is better than an empty field.
      if (wc < spec.min) (tries >= 2 && wc >= Math.min(20, spec.min) ? soft : hard).push(`too short (${wc} words, need ${spec.min}-${spec.max})`);
      if (wc > spec.max * 1.15) hard.push(`too long (${wc} words, max ${spec.max})`);
      if (q.maxLength && draft.length > q.maxLength) hard.push(`over ${q.maxLength} characters`);
      if (/\[[A-Za-z][A-Za-z ]{1,30}\]/.test(draft)) hard.push('contains a [placeholder]');
      const g = checkGrounding(draft, ctx.bank, { allowNames, contextText: ctx.job?.description });
      for (const i of g.issues.filter((x) => x.severity === 'error')) hard.push(i.message);
      const style = checkStyle(draft, { bannedPhrases: ctx.profile.preferences?.writing?.bannedPhrases, recentMessages: ctx.recentAnswers, checkRhythm: wc > 60 });
      const styleNote = styleCritique(style);
      if (!style.ok) soft.push(styleNote);
      const offTopic = ignoresTheJob(type, draft, ctx.job) ? `says nothing about ${ctx.job?.company || 'this job'}; name one specific thing from the job description` : '';
      if (offTopic) soft.push(offTopic);
      let score: number | undefined;
      let judgeNote = '';
      // The judge is a second model call: only worth it when the free checks already found something to improve.
      if (ctx.useJudge && hard.length === 0 && soft.length > 0) {
        const j = await judgeText(ctx.provider, { kind: 'answer', text: draft, jobContext: `${ctx.job?.title ?? ''} ${ctx.job?.company ?? ''} Question: ${q.label}` });
        score = j?.score;
        judgeNote = j?.critique ?? '';
        lastScore = score;
      }
      const critique = [raw !== draft ? 'Problem: the draft stated steps, causes or results the facts do not; keep to the facts' : '', ...hard.map((h) => `Problem: ${h}`), styleNote, offTopic && `Problem: ${offTopic}`, judgeNote].filter(Boolean).join('. ');
      return { hard, soft, critique, score };
    },
  });

  if (!loop.result) {
    return {
      ...base,
      source: 'fallback',
      requiresUserInput: true,
      missingInformation: loop.trace.hardIssues.includes('no answer produced')
        ? ['Your profile and resume do not say enough to answer this; please answer it yourself']
        : loop.trace.hardIssues.length ? ['Could not write a fully grounded answer; please review'] : ['No answer'],
      outline,
      quality: { attempts: loop.trace.attempts, passed: false, issues: loop.trace.hardIssues },
    };
  }
  const confidence: AnswerResult['confidence'] = loop.trace.softIssues.length ? 'MEDIUM' : (lastScore ?? 8) >= 8 ? 'HIGH' : 'MEDIUM';
  const result: AnswerResult = {
    ...base,
    answer: honest(loop.result),
    source: 'llm',
    confidence,
    groundedFactIds: usedFacts,
    quality: { attempts: loop.trace.attempts, passed: true, issues: loop.trace.softIssues, score: lastScore },
  };
  if (key) writeCache(key, result);
  return result;
}
