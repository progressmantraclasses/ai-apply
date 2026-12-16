/**
 * Grounding checker v2. Verifies that generated text only states things the candidate's data supports.
 *
 * Layers (cheap first):
 *  1. numbers   - exact token match (not substring), units kept ("40%" is not "4")
 *  2. skills    - alias aware ("Postgres" == "PostgreSQL"), technical categories only
 *  3. claims    - leadership / ownership / scale verbs need support in the data
 *  4. entities  - "at/joined/from <Capitalised Name>" must be a known employer, school or the target company
 */
import { type FactBank, norm, numberTokens } from './fact-bank';
import { bankHasSkill } from './fact-bank';
import { extractSkills, extractTechSkills } from './skills';

export type IssueKind = 'number' | 'skill' | 'claim' | 'entity';

export interface GroundingIssue {
  kind: IssueKind;
  /** The offending text as it appears in the draft. */
  text: string;
  severity: 'error' | 'warn';
  message: string;
}

export interface GroundingReport {
  ok: boolean;
  issues: GroundingIssue[];
  /** Convenience: texts of error-level issues. */
  unsupported: string[];
}

export interface GroundingOptions {
  /** Names that are allowed to appear (target company, recruiter, role title). */
  allowNames?: string[];
  /** Free text (JD, recruiter post) whose numbers / names may be echoed. Skills from here are NOT auto-allowed. */
  contextText?: string;
  /** Allow tech skills that only appear in the context (e.g. a cover letter praising the company's stack). Default false. */
  allowContextSkills?: boolean;
  /** Single digits and small counts are not policed by default. */
  policeSmallNumbers?: boolean;
}

/** Verb classes: draft uses one of `draft` -> the data must contain one of `support`. */
const CLAIM_CLASSES: Array<{ name: string; draft: RegExp; support: RegExp }> = [
  {
    name: 'led / managed a team',
    draft: /\b(led|lead|leading|managed|managing|headed|supervised|directed)\s+(?:a\s+|an\s+|the\s+|my\s+)?(?:\w+\s+){0,2}(team|engineers|developers|interns|people|squad|group|department)\b/i,
    support: /\b(?:led|lead(?:er|ers|ing|ership)?|manag(?:ed|er|ing)|headed|head of|supervis\w*|directed|team lead|tech lead|mentor\w*)\b/i,
  },
  {
    name: 'founded / owned',
    draft: /\b(founded|co-founded|cofounded|started (?:my|a) (?:own )?(?:company|startup))\b/i,
    support: /\b(?:founder|founded|co-?found\w*|ceo|started (?:a|my|our))\b/i,
  },
  {
    name: 'architected / designed at scale',
    draft: /\b(architected|designed (?:and )?(?:built )?the (?:entire|whole|complete))\b/i,
    support: /\b(?:architect\w*|designed)\b/i,
  },
  {
    name: 'scale (users / requests)',
    draft: /\b(?:scaled|serving|serve[sd]?|handling|handled|supporting)\s+(?:to\s+)?(?:over\s+|more than\s+)?[\d.,]+\s?[kKmMbB]?\+?\s+(?:users|customers|requests|rps|qps|transactions|records)/i,
    support: /[\d.,]+\s?[kKmMbB]?\+?\s+(?:users|customers|requests|rps|qps|transactions|records)/i,
  },
  {
    name: 'awarded / ranked',
    draft: /\b(won|awarded|ranked|top\s+\d+|first place|winner)\b/i,
    support: /\b(?:won|award\w*|ranked|rank|winner|prize|hackathon|top\s+\d+|first place|scholarship)\b/i,
  },
];

/** Capitalised entity after a preposition that usually introduces an employer / school. */
const ENTITY_WORD = String.raw`[A-Z][\w&'-]*(?:\.[A-Za-z][\w&'-]*)*`;
const ENTITY_RE = new RegExp(String.raw`\b(?:[Aa]t|[Jj]oined|[Ff]rom|[Ww]ith|[Ff]or)\s+(${ENTITY_WORD}(?:\s+(?:${ENTITY_WORD}|of|&)){0,3})`, 'g');
const ENTITY_STOP = new Set(
  [
    'i',
    'my',
    'the',
    'your',
    'our',
    'this',
    'that',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
    'best',
    'regards',
    'thanks',
    'thank',
    'hi',
    'hello',
    'dear',
    'linkedin',
    'github',
  ].map((x) => x.toLowerCase()),
);

/** Whole-word phrase containment ("go" is not inside "google"). */
const hasPhrase = (hay: string, needle: string): boolean => ` ${hay} `.includes(` ${needle} `);

const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());

export function checkGrounding(text: string, bank: FactBank, opts: GroundingOptions = {}): GroundingReport {
  const issues: GroundingIssue[] = [];
  const allowNames = (opts.allowNames ?? []).map(norm).filter(Boolean);
  const contextNumbers = new Set(numberTokens(opts.contextText || ''));

  // 1) numbers
  for (const raw of numberTokens(text)) {
    const bare = raw.replace(/[%kmbx+]/g, '');
    const isMetric = /[%kmbx+]$/.test(raw) || bare.includes('.') || bare.length >= 2;
    if (!isMetric && !opts.policeSmallNumbers) continue;
    // Calendar years are only policed when they are not in the data or context.
    if (bank.numbers.has(raw) || bank.numbers.has(bare) || contextNumbers.has(raw) || contextNumbers.has(bare)) continue;
    issues.push({
      kind: 'number',
      text: raw,
      severity: 'error',
      message: `Number "${raw}" is not in the candidate's data`,
    });
  }

  // 2) technical skills
  const contextSkills = opts.allowContextSkills ? new Set(extractTechSkills(opts.contextText || '')) : new Set<string>();
  for (const skill of extractTechSkills(text)) {
    if (bankHasSkill(bank, skill) || contextSkills.has(skill)) continue;
    // A skill that equals an allowed name (the company is literally called "Redis") is not a claim.
    if (allowNames.includes(norm(skill))) continue;
    issues.push({
      kind: 'skill',
      text: skill,
      severity: 'error',
      message: `"${skill}" is not listed in the candidate's skills or experience`,
    });
  }

  // 3) claim verbs
  for (const cls of CLAIM_CLASSES) {
    const m = text.match(cls.draft);
    if (m && !cls.support.test(bank.corpus)) {
      issues.push({ kind: 'claim', text: m[0], severity: 'error', message: `Unsupported claim: ${cls.name}` });
    }
  }

  // 4) entities
  const seen = new Set<string>();
  for (const m of text.matchAll(ENTITY_RE)) {
    // "At Google I led...": the pronoun after the name is not part of it.
    const name = m[1].trim().replace(/[.,;:]+$/, '').replace(/\s+I$/, '');
    const key = norm(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const first = key.split(' ')[0];
    if (ENTITY_STOP.has(first)) continue;
    if (allowNames.some((a) => hasPhrase(a, key) || hasPhrase(key, a))) continue;
    if ([...bank.entities].some((e) => hasPhrase(e, key) || hasPhrase(key, e))) continue;
    if (hasPhrase(bank.corpus, key)) continue;
    // A known skill/tool name after "with" ("with Docker") is handled by the skill layer.
    if (extractSkills(name).length) continue;
    // Only multi-word or clearly company-shaped names are errors; single capitalised words get a warning.
    issues.push({
      kind: 'entity',
      text: name,
      severity: key.includes(' ') ? 'error' : 'warn',
      message: `"${name}" is not an employer, school, project or the target company`,
    });
  }

  const errors = issues.filter((i) => i.severity === 'error');
  return { ok: errors.length === 0, issues, unsupported: errors.map((i) => i.text) };
}

/**
 * Auto-repair: remove sentences that contain error-level issues. Returns the cleaned text and what was removed.
 * Callers decide whether the remainder is still long enough to use.
 */
export function dropUnsupportedSentences(text: string, report: GroundingReport): { text: string; removed: string[] } {
  const bad = report.issues.filter((i) => i.severity === 'error').map((i) => i.text.toLowerCase());
  if (!bad.length) return { text, removed: [] };
  const paragraphs = text.split(/\n{2,}/);
  const removed: string[] = [];
  const kept = paragraphs
    .map((p) => {
      const sents = sentencesOf(p);
      const ok = sents.filter((s) => {
        const low = s.toLowerCase();
        const hit = bad.some((b) => low.includes(b));
        if (hit) removed.push(s.trim());
        return !hit;
      });
      return ok.join(' ');
    })
    .filter(Boolean);
  return { text: kept.join('\n\n'), removed };
}
