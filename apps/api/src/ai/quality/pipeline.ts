/**
 * Generate -> check -> repair loop used by every prose feature (resume bullets, email, cover letter, long answers).
 *
 * `hard` issues (unsupported facts, wrong length, placeholders) must be fixed, otherwise the caller falls back.
 * `soft` issues (style) trigger one more attempt but never block a result that is otherwise grounded.
 */

export interface Evaluation {
  hard: string[];
  soft: string[];
  /** Instruction for the next attempt, built from the issues. */
  critique: string;
  /** Optional judge score 0-10, recorded in the trace. */
  score?: number;
}

export interface QualityTrace {
  attempts: number;
  passed: boolean;
  hardIssues: string[];
  softIssues: string[];
  score?: number;
}

export interface LoopResult<T> {
  result: T | null;
  trace: QualityTrace;
}

export async function runQualityLoop<T>(spec: {
  /** Produce a draft. `critique` and `previous` are set from the second attempt on. */
  generate: (critique?: string, previous?: T) => Promise<T>;
  evaluate: (draft: T) => Promise<Evaluation> | Evaluation;
  maxAttempts?: number;
  /** Minimum judge score; below it counts as a soft issue. */
  minScore?: number;
}): Promise<LoopResult<T>> {
  const max = Math.max(1, spec.maxAttempts ?? 3);
  let critique: string | undefined;
  let previous: T | undefined;
  let best: { draft: T; ev: Evaluation } | null = null;
  let attempts = 0;

  for (let i = 0; i < max; i++) {
    attempts++;
    let draft: T;
    try {
      draft = await spec.generate(critique, previous);
    } catch (err) {
      // Provider failures are not quality problems: surface them if we have nothing else.
      if (!best) throw err;
      break;
    }
    const ev = await spec.evaluate(draft);
    const soft = [...ev.soft];
    if (spec.minScore != null && ev.score != null && ev.score < spec.minScore) {
      soft.push(`judge score ${ev.score} < ${spec.minScore}`);
    }
    const normalised: Evaluation = { ...ev, soft };

    const rank = (e: Evaluation) => e.hard.length * 10 + e.soft.length;
    if (!best || rank(normalised) < rank(best.ev)) best = { draft, ev: normalised };

    if (normalised.hard.length === 0 && normalised.soft.length === 0) break;
    critique = normalised.critique;
    previous = draft;
  }

  const ev = best?.ev;
  return {
    result: best && best.ev.hard.length === 0 ? best.draft : null,
    trace: {
      attempts,
      passed: !!ev && ev.hard.length === 0,
      hardIssues: ev?.hard ?? [],
      softIssues: ev?.soft ?? [],
      score: ev?.score,
    },
  };
}

/** Tolerant JSON extraction from an LLM reply (code fences, leading prose). */
export function parseJsonLoose<T = unknown>(raw: unknown): T {
  if (raw && typeof raw === 'object') return raw as T;
  const text = String(raw ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(text) as T;
  } catch {
    const m = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (m) return JSON.parse(m[0]) as T;
    throw new Error('AI returned malformed JSON');
  }
}

/** Per-task generation settings so every provider call is configured deliberately. */
export const TASK_CONFIG = {
  extract: { temperature: 0, maxTokens: 2500, timeoutMs: 30000 },
  map: { temperature: 0.1, maxTokens: 2500, timeoutMs: 25000 },
  option: { temperature: 0, maxTokens: 200, timeoutMs: 12000 },
  shortAnswer: { temperature: 0.3, maxTokens: 400, timeoutMs: 20000 },
  longAnswer: { temperature: 0.6, maxTokens: 900, timeoutMs: 30000 },
  email: { temperature: 0.6, maxTokens: 900, timeoutMs: 30000 },
  coverLetter: { temperature: 0.65, maxTokens: 1400, timeoutMs: 40000 },
  resume: { temperature: 0.35, maxTokens: 3500, timeoutMs: 60000 },
  judge: { temperature: 0, maxTokens: 500, timeoutMs: 20000 },
} as const;
export type TaskKind = keyof typeof TASK_CONFIG;

/** Word-count helper shared by length checks. */
export const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
