/**
 * Form-fill v2: field classifier -> structured answers -> one compact LLM call for the remaining short fields
 * -> long-form fields through the Answer Engine. Every value is validated before it leaves the API.
 */
import { countInternships } from '@applypilot/ats-adapters';
import type { FormField } from '@applypilot/shared-types';
import { sanitizeUntrusted, wrapUntrusted } from '../../common/ai-guard';
import {
  type AnswerContext,
  type AnswerResult,
  type QuestionType,
  answerQuestion,
  classifyQuestion,
  isLongType,
  resolveStructured,
  validateOption,
} from './answer-engine';
import { rankFacts, renderFacts, renderIdentity } from './fact-bank';
import { checkGrounding } from './grounding';
import { TASK_CONFIG, parseJsonLoose } from './pipeline';

export interface FormFillResult {
  mappedValues: Record<string, string>;
  missingFields: string[];
  /** Per field: how it was answered, for the UI and telemetry. */
  details: Record<string, { type: QuestionType; source: AnswerResult['source'] | 'llm-map'; confidence: AnswerResult['confidence'] }>;
  /** Long answers that need a human look. */
  needsReview: string[];
  usedLlm: boolean;
}

const MAX_LONG_PER_CALL = 12;
const LONG_CONCURRENCY = 4;
const BATCH = 25;

const fieldQ = (f: FormField) => ({
  label: f.label,
  fieldType: f.type,
  options: f.options,
  maxLength: (f as FormField & { maxLength?: number }).maxLength,
});

export async function mapFormFields(
  fields: FormField[],
  ctx: AnswerContext & { screenText?: string; resumeText?: string | null },
): Promise<FormFillResult> {
  const out: FormFillResult = { mappedValues: {}, missingFields: [], details: {}, needsReview: [], usedLlm: false };
  const shortFields: Array<{ f: FormField; type: QuestionType }> = [];
  const longFields: Array<{ f: FormField; type: QuestionType }> = [];

  for (const f of fields) {
    const q = fieldQ(f);
    const type = classifyQuestion(q);
    if (type === 'file') continue;
    const s = resolveStructured(type, q, ctx.profile);
    if (s) {
      const v = validateOption(s.answer, f.options);
      if (v) {
        out.mappedValues[f.id] = v;
        out.details[f.id] = { type, source: 'structured', confidence: 'HIGH' };
      } else if (f.required) out.missingFields.push(f.label);
      continue;
    }
    if (isLongType(type)) longFields.push({ f, type });
    else shortFields.push({ f, type });
  }

  const canUseLlm = ctx.provider.isConfigured() && ctx.provider.providerName !== 'mock';

  // ---- short fields: one compact, fact-based call per batch ------------------------------------------------
  if (canUseLlm && shortFields.length) {
    const target = [ctx.job?.title, ctx.job?.company, ctx.job?.description?.slice(0, 1200)].filter(Boolean).join(' ');
    const facts = rankFacts(ctx.bank, target || 'engineer', { limit: 10 });
    const eduFacts = ctx.bank.facts.filter((f) => f.type === 'education').slice(0, 3);
    const derived = {
      totalExperienceYears: ctx.profile.experienceYears ?? null,
      verifiedInternshipCount: countInternships(ctx.profile, ctx.resumeText),
    };
    for (let i = 0; i < shortFields.length; i += BATCH) {
      const batch = shortFields.slice(i, i + BATCH);
      const prompt = [
        'Fill each form field using ONLY the verified data below. Return JSON {"values": {"<fieldId>": string|null}, "missing": ["<fieldId>"]}.',
        'Rules: for fields with options, return ONE option exactly as written. Text fields: at most one short sentence. Unknown or not in the data: null (never guess, never invent numbers, names or dates).',
        'Do not include salary, notice period or demographic data unless the field asks for it.',
        `Fields: ${JSON.stringify(batch.map(({ f }) => ({ id: f.id, label: sanitizeUntrusted(f.label, 200).text, type: f.type, options: f.options?.slice(0, 80), required: f.required })))}`,
        `DerivedMetrics: ${JSON.stringify(derived)}`,
        'CANDIDATE:',
        renderIdentity(ctx.bank, ctx.profile),
        'FACTS:',
        renderFacts([...eduFacts, ...facts]),
        ctx.job?.title ? `Role applied for: ${[ctx.job.title, ctx.job.company].filter(Boolean).join(' at ')}` : '',
        ctx.screenText ? wrapUntrusted('page_text', ctx.screenText, 1500) : '',
      ]
        .filter(Boolean)
        .join('\n');
      try {
        const res = await ctx.provider.generateJson({
          system: 'You are a careful form-filling assistant. Truth over completeness.',
          prompt,
          ...TASK_CONFIG.map,
        });
        out.usedLlm = true;
        const parsed = parseJsonLoose<{ values?: Record<string, unknown> }>(res.data);
        for (const { f, type } of batch) {
          const raw = parsed.values?.[f.id];
          const val = typeof raw === 'string' ? raw.trim() : null;
          const checked = validateOption(val, f.options);
          if (!checked) {
            if (f.required) out.missingFields.push(f.label);
            continue;
          }
          // Free-text values are checked against the facts as well (numbers, skills, employers).
          if (!f.options?.length) {
            const g = checkGrounding(checked, ctx.bank, { allowNames: [ctx.job?.company ?? '', ctx.job?.title ?? ''], contextText: ctx.job?.description });
            if (!g.ok) {
              if (f.required) out.missingFields.push(f.label);
              continue;
            }
          }
          const cap = (f as FormField & { maxLength?: number }).maxLength;
          const maxLen = cap && cap > 0 ? Math.min(cap, 500) : 500;
          out.mappedValues[f.id] = checked.slice(0, maxLen);
          out.details[f.id] = { type, source: 'llm-map', confidence: 'MEDIUM' };
        }
      } catch {
        // Provider failure: leave these to the rule-based autofill; they are reported as missing if required.
        for (const { f } of batch) if (f.required) out.missingFields.push(f.label);
      }
    }
  }

  // ---- long-form fields: Answer Engine, bounded concurrency ----------------------------------------------------
  const longBatch = longFields.slice(0, MAX_LONG_PER_CALL);
  for (const { f } of longFields.slice(MAX_LONG_PER_CALL)) if (f.required) out.missingFields.push(f.label);
  const results: Array<{ f: FormField; r: AnswerResult | null }> = [];
  for (let i = 0; i < longBatch.length; i += LONG_CONCURRENCY) {
    const chunk = longBatch.slice(i, i + LONG_CONCURRENCY);
    const chunkRes = await Promise.all(
      chunk.map(async ({ f }) => {
        try {
          return { f, r: await answerQuestion(fieldQ(f), ctx) };
        } catch {
          return { f, r: null };
        }
      }),
    );
    results.push(...chunkRes);
  }
  for (const { f, r } of results) {
    if (r?.answer) {
      out.mappedValues[f.id] = r.answer;
      out.details[f.id] = { type: r.type, source: r.source, confidence: r.confidence };
      if (r.confidence !== 'HIGH') out.needsReview.push(f.label);
      out.usedLlm = true;
    } else if (f.required) out.missingFields.push(f.label);
  }

  out.missingFields = [...new Set(out.missingFields)];
  return out;
}
