/**
 * Form-fill v2. Saved data answers everything it can first (no model, a few ms). What is left goes to the model in as
 * few calls as sensible: short fields in one compact call per batch, long questions drafted together, all in parallel
 * under one cap. Every value is validated before it leaves the API.
 */
import { countInternships } from '@applypilot/ats-adapters';
import type { FormField } from '@applypilot/shared-types';
import { sanitizeUntrusted, wrapUntrusted } from '../../common/ai-guard';
import type { AIProvider } from '../ai-provider';
import {
  type AnswerContext,
  type AnswerResult,
  type FirstDraft,
  type QuestionType,
  answerQuestion,
  candidateBlock,
  draftTogether,
  hasReadyAnswer,
  isLongType,
  resolveFields,
  validateOption,
} from './answer-engine';
import { checkGrounding } from './grounding';
import { compactJd } from './jd-brief';
import { TASK_CONFIG, parseJsonLoose } from './pipeline';

export interface FormFillResult {
  mappedValues: Record<string, string>;
  missingFields: string[];
  /** Per field: how it was answered, for the UI and telemetry. */
  details: Record<string, { type: QuestionType; source: AnswerResult['source'] | 'llm-map'; confidence: AnswerResult['confidence'] }>;
  /** Answers that need a human look. */
  needsReview: string[];
  /** Every field left empty (required or not) and why. */
  unanswered: Array<{ id: string; label: string; reason: string }>;
  /** Only with `fastOnly`: fields a second, normal call should send for AI answers. */
  pendingFieldIds: string[];
  usedLlm: boolean;
}

export type FormFillContext = AnswerContext & {
  screenText?: string;
  /** Approved answers close to this question, best first. */
  findApproved?: (question: string, type: QuestionType) => AnswerContext['similarApproved'];
};

const MAX_LONG_PER_CALL = 24;
const LLM_CONCURRENCY = 4;
const BATCH = 25;

interface Pending {
  f: FormField;
  type: QuestionType;
  /** The value we know when no option says exactly that. */
  known?: string;
}

const fieldQ = (f: FormField) => ({ label: f.label, fieldType: f.type, options: f.options, maxLength: f.maxLength, placeholder: f.placeholder });

/** Same provider, but at most `max` model calls at a time across every part of the form. */
function withCallLimit(provider: AIProvider, max: number): AIProvider {
  let active = 0;
  const waiting: Array<() => void> = [];
  const limited = Object.create(provider) as AIProvider;
  limited.generateJson = async (params) => {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await provider.generateJson(params);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
  return limited;
}

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

function buildShortPrompt(batch: Pending[], ctx: FormFillContext): string {
  return [
    'Fill each form field using ONLY the verified data below (both FACTS and RESUME TEXT). Return JSON {"values": {"<fieldId>": string|null}, "evidence": {"<fieldId>": "<fact id or resume>"}}.',
    'Rules: for fields with options, return ONE option exactly as written. If a field has "known", that is the true value: pick the option closest to it. For remaining unanswered options or short fields, check RESUME TEXT too and pick the closest truthful option supported by the resume. Text fields: at most one short sentence. Unknown or not in the data/resume: null (never guess, never invent numbers, names or dates).',
    'For Yes/No fields answer "Yes" only when one fact or the resume text proves it and give that fact id (or "resume") in "evidence"; otherwise null. A missing skill is null, not "No".',
    'Do not include salary, notice period or demographic data.',
    `Fields: ${JSON.stringify(
      batch.map(({ f, known }) => ({
        id: f.id,
        label: sanitizeUntrusted(f.label, 200).text,
        type: f.type,
        options: f.options?.slice(0, 80),
        maxLength: f.maxLength,
        known,
      })),
    )}`,
    `DerivedMetrics: ${JSON.stringify({ totalExperienceYears: ctx.profile.experienceYears ?? null, verifiedInternshipCount: countInternships(ctx.profile, ctx.resumeText) })}`,
    candidateBlock(ctx, batch.map(({ f }) => f.label), 12),
    ctx.job?.title ? `Role applied for: ${[ctx.job.title, ctx.job.company].filter(Boolean).join(' at ')}` : '',
    wrapUntrusted('job_description', compactJd(ctx.job?.description, 1200), 1300),
    ctx.screenText ? wrapUntrusted('page_text', ctx.screenText, 1000) : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function mapFormFields(fields: FormField[], input: FormFillContext, opts: { fastOnly?: boolean } = {}): Promise<FormFillResult> {
  const out: FormFillResult = { mappedValues: {}, missingFields: [], details: {}, needsReview: [], unanswered: [], pendingFieldIds: [], usedLlm: false };
  const leaveEmpty = (f: FormField, reason: string) => {
    out.unanswered.push({ id: f.id, label: f.label, reason });
    if (f.required) out.missingFields.push(f.label);
  };

  // ---- 1. everything saved data can answer --------------------------------------------------------------------
  const resolved = resolveFields(fields, input.profile);
  const shortFields: Pending[] = [];
  const longFields: Pending[] = [];
  for (const f of fields) {
    const r = resolved.get(f.id)!;
    if (r.type === 'file') continue;
    if (r.answer) {
      out.mappedValues[f.id] = r.answer;
      out.details[f.id] = { type: r.type, source: 'structured', confidence: r.confidence ?? 'HIGH' };
      if (r.confidence === 'MEDIUM') out.needsReview.push(f.label);
    } else if (r.needsAi) (isLongType(r.type) ? longFields : shortFields).push({ f, type: r.type, known: r.known });
    else leaveEmpty(f, r.missing ?? 'not in your profile');
  }
  const finish = () => {
    out.missingFields = [...new Set(out.missingFields)];
    out.needsReview = [...new Set(out.needsReview)];
    return out;
  };

  const canUseLlm = input.provider.isConfigured() && input.provider.providerName !== 'mock';
  if (opts.fastOnly) {
    for (const { f } of [...shortFields, ...longFields]) {
      if (canUseLlm) out.pendingFieldIds.push(f.id);
      else leaveEmpty(f, 'needs an AI key');
    }
    return finish();
  }

  const ctx: FormFillContext = { ...input, provider: withCallLimit(input.provider, LLM_CONCURRENCY), useCache: true };

  // ---- 2. short fields: one compact, fact-based call per batch ---------------------------------------------------
  const runShort = async (batch: Pending[]) => {
    let values: Record<string, unknown> = {};
    let evidence: Record<string, unknown> = {};
    try {
      const res = await ctx.provider.generateJson({ system: 'You are a careful form-filling assistant. Truth over completeness.', prompt: buildShortPrompt(batch, ctx), ...TASK_CONFIG.map });
      const parsed = parseJsonLoose<{ values?: Record<string, unknown>; evidence?: Record<string, unknown> }>(res.data);
      values = parsed?.values ?? {};
      evidence = parsed?.evidence ?? {};
      out.usedLlm = true;
    } catch {
      for (const { f } of batch) leaveEmpty(f, 'AI is not available right now');
      return;
    }
    for (const { f, type } of batch) {
      const raw = values[f.id];
      let value = validateOption(typeof raw === 'string' ? raw.trim() : null, f.options);
      if (value && type === 'yes_no') {
        const cited = String(evidence[f.id] ?? '').trim();
        const factProof = ctx.bank.facts.some((x) => x.id === cited);
        const labelWords = f.label
          .toLowerCase()
          .split(/[^a-z0-9+#.]+/)
          .filter((w) => w.length >= 3 && !/^(are|you|your|have|has|had|ever|with|any|the|and|for|that|this|from|been|can|will|would|did|does|do|work|working|worked|experience|experienced|years?|year|months?|proficient|familiar|knowledge|skill|skills|willing|able|comfortable)$/.test(w));
        const resumeProof =
          cited.toLowerCase() === 'resume' &&
          Boolean(ctx.resumeText?.trim()) &&
          labelWords.length > 0 &&
          labelWords.some((w) => ctx.bank.corpus.includes(w));
        if (!/^\s*(yes|y|true)\b/i.test(value) || (!factProof && !resumeProof)) value = null;
      } else if (value && !f.options?.length) {
        // Free-text values are checked against the facts as well (numbers, skills, employers).
        const g = checkGrounding(value, ctx.bank, { allowNames: [ctx.job?.company ?? '', ctx.job?.title ?? ''], contextText: ctx.job?.description });
        if (!g.ok) value = null;
      }
      if (!value) {
        leaveEmpty(f, 'not in your profile or resume');
        continue;
      }
      const cap = f.maxLength && f.maxLength > 0 ? Math.min(f.maxLength, 500) : 500;
      out.mappedValues[f.id] = f.options?.length ? value : value.slice(0, cap);
      out.details[f.id] = { type, source: 'llm-map', confidence: 'MEDIUM' };
      if (f.options?.length) out.needsReview.push(f.label);
    }
  };

  // ---- 3. long questions: drafted together when there are many, each checked (and repaired) on its own --------------
  const runLong = async (group: Pending[]) => {
    const items = group.map((p) => ({ ...p, id: p.f.id, q: fieldQ(p.f), similar: ctx.findApproved?.(p.f.label, p.type) ?? ctx.similarApproved }));
    const together = items.filter((i) => i.type !== 'cover_letter' && !hasReadyAnswer(i.q, { ...ctx, similarApproved: i.similar }));
    let drafts = new Map<string, FirstDraft>();
    if (together.length > 1) drafts = await draftTogether(together, ctx).catch(() => new Map<string, FirstDraft>());
    await Promise.all(
      items.map(async ({ f, q, id, similar }) => {
        const r = await answerQuestion(q, { ...ctx, similarApproved: similar }, drafts.get(id)).catch(() => null);
        if (r?.source === 'llm') out.usedLlm = true;
        if (!r?.answer) return leaveEmpty(f, r?.missingInformation[0] ?? 'AI is not available right now');
        out.mappedValues[f.id] = r.answer;
        out.details[f.id] = { type: r.type, source: r.source, confidence: r.confidence };
        if (r.confidence !== 'HIGH') out.needsReview.push(f.label);
      }),
    );
  };

  if (!canUseLlm) {
    for (const { f } of shortFields) leaveEmpty(f, 'needs an AI key');
    await runLong(longFields); // approved answers are still reused; nothing else is written
    return finish();
  }

  const now = longFields.slice(0, MAX_LONG_PER_CALL);
  for (const { f } of longFields.slice(MAX_LONG_PER_CALL)) leaveEmpty(f, 'too many long questions on one page');
  const letters = now.filter((p) => p.type === 'cover_letter');
  const questions = now.filter((p) => p.type !== 'cover_letter');
  // Up to four questions run as separate parallel calls (fastest); more are spread over four calls.
  const perCall = Math.max(1, Math.ceil(questions.length / LLM_CONCURRENCY));
  await Promise.all([...chunk(shortFields, BATCH).map(runShort), ...chunk(questions, perCall).map(runLong), ...letters.map((p) => runLong([p]))]);
  return finish();
}
