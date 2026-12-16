/**
 * Answer Bank helpers: normalise questions and find the user's approved answers to similar questions.
 * No embeddings: a weighted token-overlap score is enough for application questions and has no extra cost.
 */
import { tokenize } from './fact-bank';

/** Strips company names and filler so "Why do you want to work at Acme?" equals "Why do you want to work here?". */
export function normalizeQuestion(q: string, company?: string | null): string {
  let t = (q || '').toLowerCase();
  if (company) t = t.split(company.toLowerCase()).join(' ');
  t = t
    .replace(/\b(please|kindly|briefly|describe|explain|tell us|tell me)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    // "want to work at X", "interested in working at X", "excited to join X" all ask the same thing.
    .replace(/\b(interested|interest|want|wanting|excited|motivated|motivates|joining|join|working|apply|applying|attracted|attracts|drawn|draws)\b/g, 'interest');
  return tokenize(t).sort().join(' ');
}

export function similarity(a: string, b: string): number {
  const sa = new Set(a.split(' ').filter(Boolean));
  const sb = new Set(b.split(' ').filter(Boolean));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export interface BankEntryLite {
  id: string;
  question: string;
  normalizedQuestion: string;
  questionType: string;
  answer: string;
  useCount?: number;
}

/** Best matches above the threshold, same question type first. */
export function findSimilar<T extends BankEntryLite>(entries: T[], question: string, type: string, opts: { company?: string | null; min?: number; limit?: number } = {}): T[] {
  const norm = normalizeQuestion(question, opts.company);
  const min = opts.min ?? 0.45;
  return entries
    .map((e) => ({ e, s: similarity(norm, e.normalizedQuestion) + (e.questionType === type ? 0.1 : 0) + Math.min(0.05, (e.useCount ?? 0) * 0.01) }))
    .filter((x) => x.s >= min)
    .sort((a, b) => b.s - a.s)
    .slice(0, opts.limit ?? 2)
    .map((x) => x.e);
}
