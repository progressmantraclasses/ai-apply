import type { JobFilterType } from '@applypilot/config';

export interface RuleShape {
  minMatchScore: number;
  jobTypes?: unknown;
  locations?: unknown;
  minStipend?: number | null;
  minSalary?: number | null;
  maxPerDay: number;
}

export interface RuleJob {
  jobType?: string | null;
  fresherFriendly?: boolean | null;
  careerLevel?: string | null;
  location?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
}

const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);

export function ruleAccepts(rule: RuleShape, matchScore: number, job: RuleJob, cityMatch: (loc: string | null | undefined, wanted: string[]) => boolean): { ok: boolean; why: string } {
  if (matchScore < rule.minMatchScore) return { ok: false, why: `Match ${matchScore}% is below ${rule.minMatchScore}%` };
  const types = asStrings(rule.jobTypes) as JobFilterType[];
  if (types.length) {
    const isIntern = job.jobType === 'INTERNSHIP';
    const ok = types.some((t) => (t === 'INTERNSHIP' ? isIntern : t === 'FRESHER' ? !!job.fresherFriendly && !isIntern : !isIntern));
    if (!ok) return { ok: false, why: 'Job type not in the rule' };
  }
  const wanted = asStrings(rule.locations);
  if (wanted.length && !cityMatch(job.location, wanted)) return { ok: false, why: 'Outside the rule cities' };
  const isIntern = job.jobType === 'INTERNSHIP';
  const top = job.salaryMax ?? job.salaryMin ?? null;
  const min = isIntern ? rule.minStipend : rule.minSalary;
  if (min && top !== null) {
    const value = isIntern && top > 200_000 ? top / 12 : top;
    if (value < min) return { ok: false, why: 'Pay is below the rule minimum' };
  }
  return { ok: true, why: 'Matches rule' };
}

/** Human-like pacing so a batch never hammers sites: a randomised gap between applications, longer after bursts. */
export function pacingPlan(remainingToday: number, seed = Math.random()): { delayMsMin: number; delayMsMax: number; batchSize: number; cooldownMs: number; remainingToday: number } {
  const jitter = Math.round(seed * 15_000);
  return { delayMsMin: 45_000 + jitter, delayMsMax: 120_000 + jitter, batchSize: 5, cooldownMs: 10 * 60_000, remainingToday: Math.max(0, remainingToday) };
}
