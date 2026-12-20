/**
 * LLM-as-judge: scores a draft against a rubric. Cheap (one call, temperature 0) and optional:
 * if no real provider is configured the judge is simply skipped.
 */
import { AI_SECURITY_RULES, wrapUntrusted } from '../../common/ai-guard';
import type { AIProvider } from '../ai-provider';
import { TASK_CONFIG, parseJsonLoose } from './pipeline';

export interface RubricCriterion {
  key: string;
  description: string;
}

export interface JudgeResult {
  score: number;
  scores: Record<string, number>;
  critique: string;
}

export const RUBRICS = {
  email: [
    { key: 'specific', description: 'Names the role and company and cites one concrete, relevant achievement of the candidate.' },
    { key: 'human', description: 'Sounds like a real person wrote it: natural rhythm, no clichés, no corporate filler.' },
    { key: 'clear_ask', description: 'Has one clear, low-pressure call to action.' },
    { key: 'concise', description: 'Respects the length and gets to the point quickly.' },
  ],
  coverLetter: [
    { key: 'tailored', description: 'Clearly written for this job and company; could not be reused for another role unchanged.' },
    { key: 'evidence', description: 'Maps 2+ job requirements to real, specific achievements instead of adjectives.' },
    { key: 'voice', description: 'Natural human voice, varied sentences, no clichés.' },
    { key: 'structure', description: 'Hook, proof, fit, close; confident, not begging or boasting.' },
  ],
  answer: [
    { key: 'responsive', description: 'Directly answers the question that was asked, at the right length.' },
    { key: 'specific', description: 'Uses a concrete example or fact instead of generic statements.' },
    { key: 'human', description: 'Sounds natural and honest, not rehearsed or inflated.' },
  ],
} satisfies Record<string, RubricCriterion[]>;

export async function judgeText(
  provider: AIProvider,
  params: { kind: keyof typeof RUBRICS; text: string; jobContext: string },
): Promise<JudgeResult | null> {
  if (!provider.isConfigured() || provider.providerName === 'mock') return null;
  const rubric = RUBRICS[params.kind];
  const prompt = [
    AI_SECURITY_RULES,
    'You are a strict hiring-manager style reviewer. Score the DRAFT from 0 to 10 on each criterion (10 = excellent, 6 = acceptable, below 6 = needs a rewrite).',
    'Be harsh about generic, templated or AI-sounding writing. Do not reward length.',
    `Criteria: ${JSON.stringify(rubric)}`,
    `JobContext:\n${wrapUntrusted('job_context', params.jobContext, 1500)}`,
    `DRAFT:\n${wrapUntrusted('draft', params.text, 4000)}`,
    'Return ONLY JSON: {"scores": {"<criterion key>": number}, "critique": "one or two sentences: the most important concrete fixes"}.',
  ].join('\n');
  try {
    const out = await provider.generateJson({ system: `${AI_SECURITY_RULES}\nYou are a precise writing reviewer.`, prompt, ...TASK_CONFIG.judge });
    const parsed = parseJsonLoose<{ scores?: Record<string, unknown>; critique?: unknown }>(out.data);
    const scores: Record<string, number> = {};
    for (const c of rubric) {
      const v = Number(parsed.scores?.[c.key]);
      if (Number.isFinite(v)) scores[c.key] = Math.max(0, Math.min(10, v));
    }
    const vals = Object.values(scores);
    if (!vals.length) return null;
    return {
      score: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10,
      scores,
      critique: typeof parsed.critique === 'string' ? parsed.critique.slice(0, 400) : '',
    };
  } catch {
    return null; // a judge failure must never block the user
  }
}
