import type { AcademicProfile } from '@applypilot/shared-types';

export interface EligibilityRequirements {
  minCgpa: number | null;
  minPercent: number | null;
  batchYears: number[];
  noBacklogs: boolean;
  degrees: string[];
  branches: string[];
}

export type CheckStatus = 'PASS' | 'FAIL' | 'UNKNOWN';
export interface EligibilityCheck {
  key: 'cgpa' | 'percent' | 'batch' | 'backlogs' | 'branch';
  label: string;
  status: CheckStatus;
  detail: string;
}
export interface EligibilityResult {
  verdict: 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'UNKNOWN' | 'CHECK_MANUALLY';
  requirements: EligibilityRequirements;
  checks: EligibilityCheck[];
  summary: string;
}

const BRANCHES: Array<[string, RegExp]> = [
  ['CSE', /\b(cse|computer science|cs\b|computer engineering)\b/i],
  ['IT', /\bIT\b|\binformation technology\b/],
  ['ECE', /\b(ece|electronics and communication|electronics & communication|e&c)\b/i],
  ['EEE', /\b(eee|electrical)\b/i],
  ['Mechanical', /\b(mechanical|mech)\b/i],
  ['Civil', /\bcivil\b/i],
  ['MCA', /\bmca\b/i],
  ['MBA', /\bmba\b/i],
];
const DEGREES: Array<[string, RegExp]> = [
  ['B.Tech/B.E', /\b(b\.?\s?tech|b\.?\s?e\.?\b|bachelor of engineering|bachelor of technology)\b/i],
  ['M.Tech', /\bm\.?\s?tech\b/i],
  ['MCA', /\bmca\b/i],
  ['BCA', /\bbca\b/i],
  ['B.Sc', /\bb\.?\s?sc\b/i],
  ['MBA', /\bmba\b/i],
  ['B.Com', /\bb\.?\s?com\b/i],
];

export function extractEligibility(text: string): EligibilityRequirements {
  const t = text || '';
  let minCgpa: number | null = null;
  const cg = /gpa/i.test(t) && t.match(/(\d(?:\.\d{1,2})?)\s*\+?\s*(?:cgpa|gpa)\b|(?:cgpa|gpa)[^0-9]{0,25}(\d(?:\.\d{1,2})?)/i);
  if (cg) {
    const v = Number(cg[1] ?? cg[2]);
    if (v > 0 && v <= 10) minCgpa = v;
  }
  let minPercent: number | null = null;
  // Only a percentage tied to marks counts; "80% remote" or "50% bonus" is not an eligibility rule.
  const pc = t.includes('%') && t.match(
    /(\d{2}(?:\.\d+)?)\s*%\s*(?:marks|and above|or above|throughout|aggregate|(?:marks )?in (?:class )?(?:10|12|x\b|graduation|ug|pg|academics))|(?:marks|aggregate|academics|10th|12th|graduation|percentage)[^.\n%]{0,40}?(\d{2}(?:\.\d+)?)\s*%/i,
  );
  if (pc) {
    const v = Number(pc[1] ?? pc[2]);
    if (v >= 40 && v <= 95) minPercent = v;
  }
  const batchYears = new Set<number>();
  for (const m of t.matchAll(/\b(20[2-3]\d)\b(?:\s*(?:batch|passouts?|pass[- ]?outs?|graduates?|graduating))?/gi)) {
    const year = Number(m[1]);
    const around = t.slice(Math.max(0, (m.index ?? 0) - 40), (m.index ?? 0) + 60);
    if (/batch|pass[- ]?outs?|graduat|class of|pursuing|completing/i.test(around)) batchYears.add(year);
  }
  const noBacklogs = /\bno\s+(?:active\s+|standing\s+|current\s+)?(?:backlogs?|arrears?)\b|\bwithout (?:any )?backlogs?\b/i.test(t);
  // A branch is a requirement only where the posting talks about degrees, and not when related fields are accepted.
  const branchText = t
    .split(/\n|;|\.\s/)
    .filter((l) => /\b(b\.?\s?tech|b\.?\s?e\b|m\.?\s?tech|degree|branch|branches|stream|discipline|batch|graduates?|bachelor|eligib)/i.test(l))
    .filter((l) => !/\b(related|equivalent|similar|relevant|any (?:branch|stream|discipline|degree|graduate))\b/i.test(l))
    .join('\n');
  return {
    minCgpa,
    minPercent,
    batchYears: [...batchYears].sort(),
    noBacklogs,
    degrees: DEGREES.filter(([, re]) => re.test(t)).map(([n]) => n),
    branches: BRANCHES.filter(([, re]) => re.test(branchText)).map(([n]) => n),
  };
}

export function checkEligibility(posting: string | EligibilityRequirements, academics: AcademicProfile | undefined | null): EligibilityResult {
  const req = typeof posting === 'string' ? extractEligibility(posting) : posting;
  const a = academics ?? {};
  const checks: EligibilityCheck[] = [];

  if (req.minCgpa !== null) {
    checks.push(
      a.cgpa === undefined
        ? { key: 'cgpa', label: `CGPA ${req.minCgpa}+`, status: 'UNKNOWN', detail: 'Add your CGPA to your profile' }
        : { key: 'cgpa', label: `CGPA ${req.minCgpa}+`, status: a.cgpa >= req.minCgpa ? 'PASS' : 'FAIL', detail: `You have ${a.cgpa}` },
    );
  }
  if (req.minPercent !== null) {
    const have = [a.tenthPercent, a.twelfthPercent].filter((x): x is number => x !== undefined);
    checks.push(
      have.length === 0
        ? { key: 'percent', label: `${req.minPercent}% marks`, status: 'UNKNOWN', detail: 'Add your 10th and 12th marks' }
        : { key: 'percent', label: `${req.minPercent}% marks`, status: Math.min(...have) >= req.minPercent ? 'PASS' : 'FAIL', detail: `Your lowest school mark is ${Math.min(...have)}%` },
    );
  }
  if (req.batchYears.length) {
    checks.push(
      a.batchYear === undefined
        ? { key: 'batch', label: `Batch ${req.batchYears.join('/')}`, status: 'UNKNOWN', detail: 'Add your batch year' }
        : { key: 'batch', label: `Batch ${req.batchYears.join('/')}`, status: req.batchYears.includes(a.batchYear) ? 'PASS' : 'FAIL', detail: `Your batch is ${a.batchYear}` },
    );
  }
  if (req.noBacklogs) {
    checks.push(
      a.activeBacklogs === undefined
        ? { key: 'backlogs', label: 'No active backlogs', status: 'UNKNOWN', detail: 'Add your backlog count' }
        : { key: 'backlogs', label: 'No active backlogs', status: a.activeBacklogs === 0 ? 'PASS' : 'FAIL', detail: `You have ${a.activeBacklogs}` },
    );
  }
  if (req.branches.length && a.branch) {
    const ok = req.branches.some((b) => new RegExp(b === 'CSE' ? 'cs|computer' : b === 'Mechanical' ? 'mech' : b, 'i').test(a.branch!));
    checks.push({ key: 'branch', label: `Branch: ${req.branches.join(', ')}`, status: ok ? 'PASS' : 'FAIL', detail: `Your branch is ${a.branch}` });
  }

  const fails = checks.filter((c) => c.status === 'FAIL');
  const unknown = checks.filter((c) => c.status === 'UNKNOWN');
  let verdict: EligibilityResult['verdict'];
  let summary: string;
  if (!checks.length) {
    verdict = 'UNKNOWN';
    summary = 'The posting does not state marks, batch or backlog rules.';
  } else if (fails.length) {
    verdict = 'NOT_ELIGIBLE';
    summary = `Not eligible: ${fails.map((f) => f.label).join(', ')}`;
  } else if (unknown.length) {
    verdict = 'CHECK_MANUALLY';
    summary = `Complete your profile to confirm: ${unknown.map((f) => f.label).join(', ')}`;
  } else {
    verdict = 'ELIGIBLE';
    summary = 'You meet every requirement stated in the posting.';
  }
  return { verdict, requirements: req, checks, summary };
}
